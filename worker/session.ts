import { and, eq, gt, sql, type SQL } from 'drizzle-orm'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { createMiddleware } from 'hono/factory'
import type { AppContext, Database } from './context.ts'
import { sessions, users } from './db/schema.ts'
import { ApiError } from './errors.ts'
import { randomToken, sha256 } from './security.ts'

const COOKIE = '__Host-session'
const COOKIE_OPTIONS = { path: '/', secure: true, httpOnly: true, sameSite: 'Strict' } as const
const SESSION_MS = 12 * 60 * 60 * 1000

export interface NewSession {
  token: string
  tokenHash: string
}

export async function newSession(): Promise<NewSession> {
  const token = randomToken()
  return { token, tokenHash: await sha256(token) }
}

/**
 * Saves a session only if `condition` still holds for the user. For example, a
 * login cannot finish with a password that was changed a moment earlier.
 */
export function insertSession(db: Database, session: NewSession, condition: SQL, now: number) {
  return db.insert(sessions).select(
    sql`select ${session.tokenHash}, ${users.id}, ${now}, ${now + SESSION_MS} from ${users} where ${condition}`,
  )
}

export function setSessionCookie(c: Context, session: NewSession): void {
  // No expiry date: the browser drops it when closed, and the server enforces 12 hours.
  setCookie(c, COOKIE, session.token, COOKIE_OPTIONS)
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, COOKIE, COOKIE_OPTIONS)
}

/** The hash of the session cookie sent with this request, whether or not it is valid. */
export async function sentSessionHash(c: Context): Promise<string | null> {
  const token = getCookie(c, COOKIE)
  return token !== undefined && /^[A-Za-z0-9_-]{43}$/.test(token) ? sha256(token) : null
}

export const requireSession = createMiddleware<AppContext>(async (c, next) => {
  const hash = await sentSessionHash(c)
  if (hash === null) throw new ApiError('signed_out', 401)
  const [user] = await c.var.db
    .select({ id: users.id, identifier: users.identifier, loginKeyHash: users.loginKeyHash })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hash), gt(sessions.expiresAt, Date.now())))
  if (!user) throw new ApiError('signed_out', 401)
  // A safety net for two tabs signed in as different people. It only ever
  // refuses: who the user is always comes from the session above.
  const expected = c.req.header('x-user-id')
  if (expected !== undefined && expected !== user.id) throw new ApiError('signed_out', 401)
  c.set('user', { ...user, sessionHash: hash })
  await next()
})
