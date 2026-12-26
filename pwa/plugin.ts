import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

/** Adds `sw.js` to the built app, with the list of files it may store. */
export function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    applyToEnvironment: (environment) => environment.name === 'client',
    writeBundle: {
      order: 'post',
      sequential: true,
      handler({ dir }) {
        if (dir === undefined) throw new Error('No output folder')
        const hash = (text: string | Uint8Array) => createHash('sha256').update(text).digest('hex')
        const names = readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll('\\', '/'))
          .filter((name) => name !== 'sw.js')
          .sort()
        const hashes = names.map((name) => [name, hash(readFileSync(join(dir, name)))] as const)
        if (!names.includes('index.html')) throw new Error('The page was not built yet')

        // Files starting with _ are settings for Cloudflare, which it never serves.
        const files = Object.fromEntries(
          hashes.filter(([name]) => !name.startsWith('_')).map(([name, sum]) => [name === 'index.html' ? '/' : `/${name}`, sum]),
        )
        const source = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
        // Counts those settings and this code too: a change to either is a new version.
        const version = hash(JSON.stringify([hashes, source])).slice(0, 16)
        writeFileSync(
          join(dir, 'sw.js'),
          source.replace('__VERSION__', () => version).replace('__FILES__', () => JSON.stringify(files, null, 2)),
        )
      },
    },
  }
}
