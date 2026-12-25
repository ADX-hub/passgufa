import { and, asc, count, eq, gt, isNull, lt, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { Hono } from 'hono'
import type { VaultChange, VaultPage } from '../../shared/api.ts'
import { readBody } from '../body.ts'
import type { AppContext, Database } from '../context.ts'
import { users, vaultItems } from '../db/schema.ts'
import { ApiError } from '../errors.ts'
import { requireSession } from '../session.ts'
import { readItemId, readVaultChanges } from '../validate.ts'

const PAGE_SIZE = 100
const MAX_ITEMS = 5000
const UNDO_MS = 60 * 60 * 1000

export const vault = new Hono<AppContext>()
vault.use(requireSession)

// Every query in this file must filter by `userId`, and it must come from
// `c.var.user.id` (the session), never from the request.

vault.get('/items', async (c) => {
  const userId = c.var.user.id
  const after = c.req.query('after')
  const rows = await c.var.db
    .select()
    .from(vaultItems)
    .where(
      and(
        eq(vaultItems.userId, userId),
        isNull(vaultItems.deletedAt),
        after === undefined ? undefined : gt(vaultItems.id, readItemId(after)),
      ),
    )
    .orderBy(asc(vaultItems.id))
    .limit(PAGE_SIZE + 1)
  const page = rows.slice(0, PAGE_SIZE)
  return c.json<VaultPage>({
    items: page.map((row) => ({
      id: row.id,
      revision: row.revision,
      sealed: { ciphertext: row.ciphertext, iv: row.iv, cryptoVersion: row.cryptoVersion },
    })),
    next: rows.length > PAGE_SIZE ? page[page.length - 1].id : null,
  })
})

/**
 * Stops the whole batch unless every item is still as the browser last saw it:
 * owned by this user, at the same revision, and deleted or not as expected.
 * SQLite has no "raise" outside triggers, so a mismatch reads invalid JSON,
 * which is an error, and an error undoes the entire batch.
 */
function requireUnchanged(db: Database, userId: string, changes: Exclude<VaultChange, { op: 'create' }>[]) {
  const expected = JSON.stringify(changes.map((change) => [change.id, change.revision, Number(change.op === 'restore')]))
  // Names are written out because Drizzle leaves out table names here, and json_each also has an `id`.
  const check = sql<number>`case when (
      select count(*) from json_each(${expected}) as wanted
      join vault_items as item on item.user_id = ${userId}
        and item.id = wanted.value ->> 0
        and item.revision = wanted.value ->> 1
        and (item.deleted_at is not null) = wanted.value ->> 2
    ) = ${changes.length} then 1 else json('conflict') end`
  // Every signed-in user has exactly one row here, so the check runs exactly once.
  return db.select({ check }).from(users).where(eq(users.id, userId))
}

vault.post('/changes', async (c) => {
  const { db } = c.var
  const userId = c.var.user.id
  const changes = await readBody(c, readVaultChanges)
  const now = Date.now()

  const creates = changes.filter((change) => change.op === 'create')
  const others = changes.filter((change) => change.op !== 'create')
  const idList = (op: 'delete' | 'restore') =>
    JSON.stringify(others.filter((change) => change.op === op).map((change) => change.id))

  if (creates.length > 0) {
    const [{ total }] = await db.select({ total: count() }).from(vaultItems).where(eq(vaultItems.userId, userId))
    if (total + creates.length > MAX_ITEMS) throw new ApiError('vault_full', 409)
  }

  const saves = changes.flatMap((change): BatchItem<'sqlite'>[] => {
    if (change.op === 'create') {
      return [
        db.insert(vaultItems).values({ userId, id: change.id, ...change.sealed, revision: 1, updatedAt: now }),
      ]
    }
    if (change.op === 'update') {
      return [
        db
          .update(vaultItems)
          .set({ ...change.sealed, revision: change.revision + 1, updatedAt: now })
          .where(and(eq(vaultItems.userId, userId), eq(vaultItems.id, change.id))),
      ]
    }
    return []
  })

  try {
    // One database transaction: either every change is saved, or none is.
    await db.batch([
      requireUnchanged(db, userId, others),
      db
        .update(vaultItems)
        .set({ deletedAt: now, updatedAt: now, revision: sql`${vaultItems.revision} + 1` })
        .where(
          and(
            eq(vaultItems.userId, userId),
            sql`${vaultItems.id} in (select value from json_each(${idList('delete')}))`,
          ),
        ),
      db
        .update(vaultItems)
        .set({ deletedAt: null, updatedAt: now, revision: sql`${vaultItems.revision} + 1` })
        .where(
          and(
            eq(vaultItems.userId, userId),
            sql`${vaultItems.id} in (select value from json_each(${idList('restore')}))`,
          ),
        ),
      ...saves,
      // Items deleted long enough ago that undo is over.
      db.delete(vaultItems).where(and(eq(vaultItems.userId, userId), lt(vaultItems.deletedAt, now - UNDO_MS))),
    ])
  } catch (error) {
    if (isConflict(error)) throw new ApiError('conflict', 409)
    throw error
  }
  return c.json({ ok: true })
})

/** Looks through nested errors, because Drizzle wraps the database's own. */
function isConflict(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (/malformed JSON|UNIQUE constraint failed: vault_items/.test(current.message)) return true
  }
  return false
}
