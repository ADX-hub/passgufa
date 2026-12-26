import { and, eq, ne, sql } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { readBody } from '../body.ts'
import type { AppContext } from '../context.ts'
import { sessions, users, vaultItems } from '../db/schema.ts'
import { ApiError } from '../errors.ts'
import { limitGuesses } from '../rateLimit.ts'
import { matchesHash, sha256 } from '../security.ts'
import { clearSessionCookie, requireSession } from '../session.ts'
import { readChangePassword, readDeleteAccount, readEmpty, readNewRecoveryKey } from '../validate.ts'

export const account = new Hono<AppContext>()
account.use(requireSession)

/** Wrong answers count towards the same limits as logging in. */
async function requireCurrentPassword(c: Context<AppContext>, currentLoginKey: string): Promise<void> {
  const { db, ip, user } = c.var
  const limit = await limitGuesses(db, c.env.SERVER_SECRET, 'login', ip, user.identifier)
  if (!(await matchesHash(currentLoginKey, user.loginKeyHash))) throw new ApiError('wrong_details', 403)
  await limit.succeeded()
}

account.post('/password', async (c) => {
  const { db, user } = c.var
  const body = await readBody(c, readChangePassword)
  await requireCurrentPassword(c, body.currentLoginKey)
  const loginKeyHash = await sha256(body.loginKey)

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
        updatedAt: Date.now(),
      })
      .where(and(eq(users.id, user.id), eq(users.loginKeyHash, user.loginKeyHash)))
      .returning({ id: users.id }),
    db
      .delete(sessions)
      .where(
        and(
          eq(sessions.userId, user.id),
          ne(sessions.tokenHash, user.sessionHash),
          sql`exists (select 1 from ${users} where ${users.id} = ${user.id} and ${users.loginKeyHash} = ${loginKeyHash})`,
        ),
      ),
  ])
  if (changed.length === 0) throw new ApiError('conflict', 409)
  return c.json({ ok: true })
})

account.post('/recovery-key', async (c) => {
  const { db, user } = c.var
  const body = await readBody(c, readNewRecoveryKey)
  await requireCurrentPassword(c, body.currentLoginKey)
  const changed = await db
    .update(users)
    .set({
      recoveryLoginKeyHash: await sha256(body.recoveryLoginKey),
      recoveryWrappedVaultKey: body.recoveryWrappedVaultKey.ciphertext,
      recoveryWrappedVaultKeyIv: body.recoveryWrappedVaultKey.iv,
      recoveryConfirmedAt: null,
      updatedAt: Date.now(),
    })
    .where(and(eq(users.id, user.id), eq(users.loginKeyHash, user.loginKeyHash)))
    .returning({ id: users.id })
  if (changed.length === 0) throw new ApiError('conflict', 409)
  return c.json({ ok: true })
})

account.post('/recovery-confirmed', async (c) => {
  await readBody(c, readEmpty)
  await c.var.db.update(users).set({ recoveryConfirmedAt: Date.now() }).where(eq(users.id, c.var.user.id))
  return c.json({ ok: true })
})

account.post('/delete', async (c) => {
  const { db, user } = c.var
  const body = await readBody(c, readDeleteAccount)
  await requireCurrentPassword(c, body.currentLoginKey)
  // Does nothing if the password was changed a moment ago, for example by the real owner.
  const unchanged = sql`exists (select 1 from ${users} where ${users.id} = ${user.id} and ${users.loginKeyHash} = ${user.loginKeyHash})`

  // One database transaction: either every line below happens, or none does.
  const [, , deleted] = await db.batch([
    db.delete(vaultItems).where(and(eq(vaultItems.userId, user.id), unchanged)),
    db.delete(sessions).where(and(eq(sessions.userId, user.id), unchanged)),
    db
      .delete(users)
      .where(and(eq(users.id, user.id), eq(users.loginKeyHash, user.loginKeyHash)))
      .returning({ id: users.id }),
  ])
  if (deleted.length === 0) throw new ApiError('conflict', 409)
  clearSessionCookie(c)
  return c.json({ ok: true })
})
