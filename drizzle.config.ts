import { defineConfig } from 'drizzle-kit'

// Only used to write SQL files into migrations/. It never connects to a database.
export default defineConfig({
  dialect: 'sqlite',
  schema: './worker/db/schema.ts',
  out: './migrations',
})
