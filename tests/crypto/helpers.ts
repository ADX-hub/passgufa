import { argon2Sync, hkdfSync } from 'node:crypto'
import { toBase64Url, utf8 } from '../../src/crypto/bytes.ts'
import { deriveKeysFromPassword, type KdfSettings } from '../../src/crypto/keys.ts'

export const settings: KdfSettings = {
  salt: toBase64Url(utf8('fake-salt-16byte')),
  memoryKib: 65536,
  iterations: 3,
  parallelism: 1,
}

/** The login key worked out by Node's own Argon2id and HKDF, not by the app. */
export function expectedLoginKey(normalised: string): string {
  const master = argon2Sync('argon2id', {
    message: Buffer.from(normalised, 'utf8'),
    nonce: Buffer.from('fake-salt-16byte'),
    parallelism: 1,
    tagLength: 32,
    memory: 65536,
    passes: 3,
  })
  return Buffer.from(hkdfSync('sha256', master, '', 'password-manager/v1/login', 32)).toString('base64url')
}

export async function loginKey(password: string, kdf = settings): Promise<string> {
  return (await deriveKeysFromPassword(password, kdf)).loginKey
}
