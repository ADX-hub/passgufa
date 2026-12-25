import { eq, sql } from 'drizzle-orm'
import type { Database } from './context.ts'
import { rateLimits } from './db/schema.ts'
import { ApiError } from './errors.ts'
import { hmacText } from './security.ts'

const MINUTE = 60_000

interface Bucket {
  key: string
  limit: number
  windowMs: number
}

/**
 * Counts one try, and refuses it if the limit is already used up. Counting
 * happens before the password check, so many tries at once cannot slip past.
 */
async function take(db: Database, bucket: Bucket, now: number): Promise<void> {
  const expiresAt = now + bucket.windowMs
  const [row] = await db
    .insert(rateLimits)
    .values({ keyHash: bucket.key, failures: 1, windowStartedAt: now, expiresAt })
    .onConflictDoUpdate({
      target: rateLimits.keyHash,
      set: {
        failures: sql`case when ${rateLimits.expiresAt} <= ${now} then 1 else ${rateLimits.failures} + 1 end`,
        windowStartedAt: sql`case when ${rateLimits.expiresAt} <= ${now} then ${now} else ${rateLimits.windowStartedAt} end`,
        expiresAt: sql`case when ${rateLimits.expiresAt} <= ${now} then ${expiresAt} else ${rateLimits.expiresAt} end`,
      },
    })
    .returning()
  if (row.failures > bucket.limit) {
    throw new ApiError('too_many_tries', 429, Math.max(1, Math.ceil((row.expiresAt - now) / 1000)))
  }
}

/** Gives a try back after it turned out to be correct. */
async function giveBack(db: Database, key: string): Promise<void> {
  await db
    .update(rateLimits)
    .set({ failures: sql`max(0, ${rateLimits.failures} - 1)` })
    .where(eq(rateLimits.keyHash, key))
}

export type GuessKind = 'login' | 'recovery'

export interface GuessLimit {
  /** Call when the password or recovery key was right. */
  succeeded(): Promise<void>
}

async function guessKeys(secret: string, kind: GuessKind, ip: string, identifier: string) {
  const [perIp, perPair, perIdentifier] = await Promise.all([
    hmacText(secret, `limit:${kind}:ip:${ip}`),
    hmacText(secret, `limit:${kind}:pair:${JSON.stringify([ip, identifier])}`),
    hmacText(secret, `limit:${kind}:identifier:${identifier}`),
  ])
  return { perIp, perPair, perIdentifier }
}

/** Limits guesses at a password or recovery key. */
export async function limitGuesses(
  db: Database,
  secret: string,
  kind: GuessKind,
  ip: string,
  identifier: string,
): Promise<GuessLimit> {
  const now = Date.now()
  const keys = await guessKeys(secret, kind, ip, identifier)
  // One at a time, so a blocked address stops adding to the identifier's count
  // and cannot keep the real owner out for longer.
  await take(db, { key: keys.perIp, limit: 30, windowMs: 15 * MINUTE }, now)
  await take(db, { key: keys.perPair, limit: 5, windowMs: 15 * MINUTE }, now)
  await take(db, { key: keys.perIdentifier, limit: 100, windowMs: 60 * MINUTE }, now)
  return {
    async succeeded() {
      await Promise.all([
        db.delete(rateLimits).where(eq(rateLimits.keyHash, keys.perPair)),
        giveBack(db, keys.perIp),
        giveBack(db, keys.perIdentifier),
      ])
    },
  }
}

/** After recovery, earlier wrong passwords should not block the new one. */
export async function forgetWrongPasswords(
  db: Database,
  secret: string,
  ip: string,
  identifier: string,
): Promise<void> {
  const { perPair } = await guessKeys(secret, 'login', ip, identifier)
  await db.delete(rateLimits).where(eq(rateLimits.keyHash, perPair))
}

/** Limits checking which names are taken. */
export async function limitSignUpTries(db: Database, secret: string, ip: string): Promise<void> {
  const key = await hmacText(secret, `limit:signup-try:ip:${ip}`)
  await take(db, { key, limit: 30, windowMs: 15 * MINUTE }, Date.now())
}

/** Limits new accounts. Gives the try back if no account was made. */
export async function limitNewAccounts(db: Database, secret: string, ip: string): Promise<() => Promise<void>> {
  const key = await hmacText(secret, `limit:signup:ip:${ip}`)
  await take(db, { key, limit: 5, windowMs: 60 * MINUTE }, Date.now())
  return () => giveBack(db, key)
}

/**
 * The visitor's address, set by Cloudflare. One home or phone often controls a
 * whole block of IPv6 addresses, so those are counted as the one block.
 */
export function clientIp(headers: Headers): string {
  const ip = headers.get('cf-connecting-ip') ?? 'local'
  if (!ip.includes(':') || ip.includes('.')) return ip
  const [start, end] = ip.toLowerCase().split('::')
  const head = start ? start.split(':') : []
  const tail = end ? end.split(':') : []
  const missing = Math.max(0, 8 - head.length - tail.length)
  const groups = end === undefined ? head : [...head, ...Array<string>(missing).fill('0'), ...tail]
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`
}
