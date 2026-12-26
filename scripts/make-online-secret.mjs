// Makes a new random SERVER_SECRET for the online app and never shows it.
// The file is in a folder that git ignores. Delete it after the first deploy.
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'

const file = '.cloudflare/online-secret.json'
mkdirSync('.cloudflare', { recursive: true })
try {
  // 'wx' refuses to replace a file that is already there.
  writeFileSync(file, JSON.stringify({ SERVER_SECRET: randomBytes(32).toString('hex') }), { flag: 'wx' })
  console.log(`Saved a new random secret in ${file}`)
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.log(`${file} already exists, keeping it`)
}
