import { computeArgon2id, type Argon2Input, type Argon2Reply } from './argon2Core.ts'
import type { Bytes } from './bytes.ts'

/**
 * Runs Argon2id in a background thread so the screen stays responsive.
 * The thread is closed after each use, which also frees its memory.
 */
export function runArgon2id(input: Argon2Input): Promise<Bytes> {
  // Node, used by the tests, has no browser-style Worker.
  if (typeof Worker === 'undefined') return computeArgon2id(input)

  return new Promise<Bytes>((resolve, reject) => {
    const worker = new Worker(new URL('./argon2.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<Argon2Reply>) => {
      worker.terminate()
      if ('key' in event.data) resolve(event.data.key)
      else reject(new Error(event.data.error))
    }
    worker.onerror = () => {
      worker.terminate()
      reject(new Error('Argon2id could not run'))
    }
    worker.postMessage(input)
  })
}
