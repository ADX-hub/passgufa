import { computeArgon2id, type Argon2Input, type Argon2Reply } from './argon2Core.ts'

self.onmessage = async (event: MessageEvent<Argon2Input>) => {
  let reply: Argon2Reply
  try {
    reply = { key: await computeArgon2id(event.data) }
  } catch {
    reply = { error: 'Argon2id could not run' }
  }
  self.postMessage(reply)
}
