import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    appUrl: string
    /** The server settings that a build gets when nobody asks for open sign-ups. */
    ordinaryBuild: { workersDev?: boolean; previewUrls?: boolean; env: Record<string, { value?: string; id?: string }> }
  }
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

/** Puts in the fake account that an earlier version of the app made. See olderAccount.test.ts. */
function addOlderAccount(state: string): void {
  const folder = join(state, 'v3', 'd1')
  const name = readdirSync(folder, { recursive: true, encoding: 'utf8' }).find((file) => /[0-9a-f]{64}\.sqlite$/.test(file))!
  const database = new DatabaseSync(join(folder, name))
  const older = JSON.parse(readFileSync('tests/fixtures/olderAccount.json', 'utf8'))
  for (const table of ['users', 'vault_items']) {
    for (const row of older[table] as Record<string, string | number | null>[]) {
      const columns = Object.keys(row)
      database.prepare(`insert into ${table} (${columns.join()}) values (${columns.map(() => '?').join()})`).run(...Object.values(row))
    }
  }
  database.close()
}

/** Builds the app and serves it with a new, empty database in a temporary folder. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const state = mkdtempSync(join(tmpdir(), 'password-manager-test-'))
  const env = { ...process.env, NODE_ENV: 'production', TEST_STATE: state }
  const run = (args: string[]) => execFileSync(process.execPath, args, { env, stdio: 'pipe' })
  const vite = 'node_modules/vite/bin/vite.js'
  run([vite, 'build'])
  project.provide(
    'ordinaryBuild',
    JSON.parse(readFileSync('.cloudflare/output/v1/workers/default/worker.config.json', 'utf8')),
  )
  run([vite, 'build', '--mode', 'local-open'])
  // --local is essential: without it this command changes an online database.
  const cf = ['d1', 'migrations', 'apply', '00000000-0000-4000-8000-000000000000', '--local', '--persist-to', state]
  run(['node_modules/cf/bin/cf', ...cf])
  addOlderAccount(state)

  const port = await freePort()
  // It has its own port and database, so it may run beside a preview you have open.
  const args = [vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock']
  const server = spawn(process.execPath, args, { env, stdio: 'ignore' })
  const stopped = new Promise((resolve) => server.once('exit', resolve))
  const appUrl = `http://127.0.0.1:${port}/`
  const deadline = Date.now() + 30_000
  while (!(await fetch(appUrl).then((reply) => reply.ok, () => false))) {
    if (Date.now() > deadline || server.exitCode !== null) throw new Error('The test server did not start')
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  project.provide('appUrl', appUrl)

  return async () => {
    server.kill()
    await stopped
    rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}
