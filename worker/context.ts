import type { DrizzleD1Database } from 'drizzle-orm/d1'

export type Database = DrizzleD1Database

/** The signed-in user. Only ever set from a valid session cookie. */
export interface SignedInUser {
  id: string
  identifier: string
  loginKeyHash: string
  sessionHash: string
}

export interface AppContext {
  Bindings: Env
  Variables: {
    db: Database
    ip: string
    user: SignedInUser
  }
}
