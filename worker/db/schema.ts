import { sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// Times are milliseconds (UTC). Binary values are base64url text.

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull().unique(),
    identifierType: text('identifier_type', { enum: ['username', 'phone'] }).notNull(),
    kdfSalt: text('kdf_salt').notNull(),
    kdfMemoryKib: integer('kdf_memory_kib').notNull(),
    kdfIterations: integer('kdf_iterations').notNull(),
    kdfParallelism: integer('kdf_parallelism').notNull(),
    loginKeyHash: text('login_key_hash').notNull(),
    wrappedVaultKey: text('wrapped_vault_key').notNull(),
    wrappedVaultKeyIv: text('wrapped_vault_key_iv').notNull(),
    recoveryLoginKeyHash: text('recovery_login_key_hash').notNull(),
    recoveryWrappedVaultKey: text('recovery_wrapped_vault_key').notNull(),
    recoveryWrappedVaultKeyIv: text('recovery_wrapped_vault_key_iv').notNull(),
    cryptoVersion: integer('crypto_version').notNull(),
    recoveryConfirmedAt: integer('recovery_confirmed_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [check('users_identifier_type', sql`${table.identifierType} in ('username', 'phone')`)],
)

export const sessions = sqliteTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [index('sessions_user_id').on(table.userId), index('sessions_expires_at').on(table.expiresAt)],
)

export const vaultItems = sqliteTable(
  'vault_items',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    ciphertext: text('ciphertext').notNull(),
    iv: text('iv').notNull(),
    cryptoVersion: integer('crypto_version').notNull(),
    revision: integer('revision').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index('vault_items_user_deleted').on(table.userId, table.deletedAt),
  ],
)

export const rateLimits = sqliteTable(
  'rate_limits',
  {
    keyHash: text('key_hash').primaryKey(),
    failures: integer('failures').notNull(),
    windowStartedAt: integer('window_started_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [index('rate_limits_expires_at').on(table.expiresAt)],
)
