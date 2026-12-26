import { and, eq, lte, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import type { KdfSettings, LoginResponse, RecoveryStartResponse, Sealed, SignUpStatus } from '../../shared/api.ts'
import { readBody } from '../body.ts'
import type { AppContext } from '../context.ts'
import { rateLimits, sessions, users } from '../db/schema.ts'
import { ApiError } from '../errors.ts'
import { forgetWrongPasswords, limitGuesses, limitNewAccounts, limitSignUpTries } from '../rateLimit.ts'
import { fakeSalt, matchesHash, sha256 } from '../security.ts'
import { clearSessionCookie, insertSession, newSession, sentSessionHash, setSessionCookie } from '../session.ts'
import {
  readEmpty,
  readIdentifierRequest,
  readLogin,
  readRecoveryFinish,
  readRecoveryStart,
  readSignUp,
  requireIdentifier,
} from '../validate.ts'

export const auth = new Hono<AppContext>()

auth.post('/params', async (c) => {
  const { value: identifier } = requireIdentifier((await readBody(c, readIdentifierRequest)).identifier)
  // Worked out every time, so known and unknown names take similar time.
  const madeUp = await fakeSalt(c.env.SERVER_SECRET, identifier)
  const [user] = await c.var.db
    .select({
      salt: users.kdfSalt,
      memoryKib: users.kdfMemoryKib,
      iterations: users.kdfIterations,
      parallelism: users.kdfParallelism,
    })
    .from(users)
    .where(eq(users.identifier, identifier))
  return c.json<KdfSettings>(user ?? { salt: madeUp, memoryKib: 65536, iterations: 3, parallelism: 1 })
})

/** Only the exact word opens sign-ups, so a missing or misspelt setting keeps them closed. */
const signUpsOpen = (env: Env): boolean => env.SIGN_UPS === 'open'

auth.get('/signup', (c) => c.json<SignUpStatus>({ open: signUpsOpen(c.env) }))

auth.post('/signup', async (c) => {
  // First, so that a closed sign-up reads nothing and says nothing about names.
  if (!signUpsOpen(c.env)) throw new ApiError('sign_ups_closed', 403)
  const { db, ip } = c.var
  const body = await readBody(c, readSignUp)
  const identifier = requireIdentifier(body.identifier)
  await limitSignUpTries(db, c.env.SERVER_SECRET, ip)

  const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.identifier, identifier.value))
  if (taken) throw new ApiError('identifier_taken', 409)

  const giveBackTry = await limitNewAccounts(db, c.env.SERVER_SECRET, ip)
  const now = Date.now()
  const session = await newSession()
  const [loginKeyHash, recoveryLoginKeyHash] = await Promise.all([sha256(body.loginKey), sha256(body.recoveryLoginKey)])

  const inserted = await db.batch([
    db
      .insert(users)
      .values({
        id: body.userId,
        identifier: identifier.value,
        identifierType: identifier.type,
        kdfSalt: body.kdf.salt,
        kdfMemoryKib: body.kdf.memoryKib,
        kdfIterations: body.kdf.iterations,
        kdfParallelism: body.kdf.parallelism,
        loginKeyHash,
        wrappedVaultKey: body.wrappedVaultKey.ciphertext,
        wrappedVaultKeyIv: body.wrappedVaultKey.iv,
        recoveryLoginKeyHash,
        recoveryWrappedVaultKey: body.recoveryWrappedVaultKey.ciphertext,
        recoveryWrappedVaultKeyIv: body.recoveryWrappedVaultKey.iv,
        cryptoVersion: body.wrappedVaultKey.cryptoVersion,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: users.id }),
    insertSession(db, session, sql`${users.id} = ${body.userId} and ${users.loginKeyHash} = ${loginKeyHash}`, now),
  ])
  if (inserted[0].length === 0) {
    // Someone took the name between the check above and now.
    await giveBackTry()
    throw new ApiError('identifier_taken', 409)
  }
  setSessionCookie(c, session)
  return c.json({ ok: true }, 201)
})

auth.post('/login', async (c) => {
  const { db, ip } = c.var
  const body = await readBody(c, readLogin)
  const { value: identifier } = requireIdentifier(body.identifier)
  const limit = await limitGuesses(db, c.env.SERVER_SECRET, 'login', ip, identifier)

  const [user] = await db.select().from(users).where(eq(users.identifier, identifier))
  if (!(await matchesHash(body.loginKey, user?.loginKeyHash))) throw new ApiError('wrong_details', 401)

  const now = Date.now()
  const session = await newSession()
  const oldSession = await sentSessionHash(c)
  const [saved] = await db.batch([
    insertSession(db, session, sql`${users.id} = ${user.id} and ${users.loginKeyHash} = ${user.loginKeyHash}`, now),
    db.delete(sessions).where(eq(sessions.tokenHash, oldSession ?? '')),
    db.delete(sessions).where(lte(sessions.expiresAt, now)),
    db.delete(rateLimits).where(lte(rateLimits.expiresAt, now)),
  ])
  if (saved.meta.changes !== 1) throw new ApiError('wrong_details', 401)

  await limit.succeeded()
  setSessionCookie(c, session)
  return c.json<LoginResponse>({
    userId: user.id,
    wrappedVaultKey: {
      ciphertext: user.wrappedVaultKey,
      iv: user.wrappedVaultKeyIv,
      cryptoVersion: user.cryptoVersion,
    },
    recoveryConfirmed: user.recoveryConfirmedAt !== null,
  })
})

auth.post('/recovery/start', async (c) => {
  const { db, ip } = c.var
  const body = await readBody(c, readRecoveryStart)
  const { value: identifier } = requireIdentifier(body.identifier)
  const limit = await limitGuesses(db, c.env.SERVER_SECRET, 'recovery', ip, identifier)

  const [user] = await db.select().from(users).where(eq(users.identifier, identifier))
  if (!(await matchesHash(body.recoveryLoginKey, user?.recoveryLoginKeyHash))) throw new ApiError('wrong_details', 401)

  await limit.succeeded()
  const recoveryWrappedVaultKey: Sealed = {
    ciphertext: user.recoveryWrappedVaultKey,
    iv: user.recoveryWrappedVaultKeyIv,
    cryptoVersion: user.cryptoVersion,
  }
  return c.json<RecoveryStartResponse>({ userId: user.id, recoveryWrappedVaultKey })
})

auth.post('/recovery/finish', async (c) => {
  const { db, ip } = c.var
  const body = await readBody(c, readRecoveryFinish)
  const { value: identifier } = requireIdentifier(body.identifier)
  const limit = await limitGuesses(db, c.env.SERVER_SECRET, 'recovery', ip, identifier)

  const [user] = await db.select().from(users).where(eq(users.identifier, identifier))
  if (!(await matchesHash(body.recoveryLoginKey, user?.recoveryLoginKeyHash))) throw new ApiError('wrong_details', 401)

  const now = Date.now()
  const session = await newSession()
  const [loginKeyHash, recoveryLoginKeyHash] = await Promise.all([
    sha256(body.loginKey),
    sha256(body.newRecovery.recoveryLoginKey),
  ])
  const updated = sql`${users.id} = ${user.id} and ${users.loginKeyHash} = ${loginKeyHash} and ${users.recoveryLoginKeyHash} = ${recoveryLoginKeyHash}`

  // One database transaction: either every line below happens, or none does.
  const [changed] = await db.batch([
    db
      .update(users)
      .set({
        kdfSalt: body.kdf.salt,
        kdfMemoryKib: body.kdf.memoryKib,
        kdfIterations: body.kdf.iterations,
        kdfParallelism: body.kdf.parallelism,
        loginKeyHash,
        wrappedVaultKey: body.wrappedVaultKey.ciphertext,
        wrappedVaultKeyIv: body.wrappedVaultKey.iv,
        recoveryLoginKeyHash,
        recoveryWrappedVaultKey: body.newRecovery.recoveryWrappedVaultKey.ciphertext,
        recoveryWrappedVaultKeyIv: body.newRecovery.recoveryWrappedVaultKey.iv,
        recoveryConfirmedAt: null,
        updatedAt: now,
      })
      .where(and(eq(users.id, user.id), eq(users.recoveryLoginKeyHash, user.recoveryLoginKeyHash)))
      .returning({ id: users.id }),
    db.delete(sessions).where(sql`${sessions.userId} in (select ${users.id} from ${users} where ${updated})`),
    insertSession(db, session, updated, now),
  ])
  if (changed.length === 0) throw new ApiError('conflict', 409)

  await Promise.all([limit.succeeded(), forgetWrongPasswords(db, c.env.SERVER_SECRET, ip, identifier)])
  setSessionCookie(c, session)
  return c.json({ ok: true })
})

auth.post('/logout', async (c) => {
  await readBody(c, readEmpty)
  const hash = await sentSessionHash(c)
  if (hash !== null) await c.var.db.delete(sessions).where(eq(sessions.tokenHash, hash))
  clearSessionCookie(c)
  return c.json({ ok: true })
})
