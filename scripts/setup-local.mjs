// Prepares this computer for local development. Never touches anything online.
import { execSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'

if (existsSync('.dev.vars')) {
  console.log('.dev.vars already exists, keeping it')
} else {
  writeFileSync('.dev.vars', `SERVER_SECRET=${randomBytes(32).toString('hex')}\n`)
  console.log('Created .dev.vars with a new random secret')
}

// --local is essential: without it this command changes an online database.
execSync('npx cf d1 migrations apply 00000000-0000-4000-8000-000000000000 --local', { stdio: 'inherit' })
