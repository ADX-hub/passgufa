import type { KdfSettings } from '../../shared/api.ts'
import { runArgon2id } from './argon2.ts'
import { fromBase64Url, randomBytes, toBase64Url, utf8, type Bytes } from './bytes.ts'
import { decodeRecoveryKey } from './recoveryKey.ts'

export type { KdfSettings }

export interface DerivedKeys {
  /** Sent to the server to prove knowledge of the secret. Base64url, 256 bits. */
  loginKey: string
  /** Wraps and unwraps the vault key. Never leaves the browser and cannot be exported. */
  unlockingKey: CryptoKey
}

const MIN_SALT_BYTES = 16
const MIN_MEMORY_KIB = 64 * 1024
const MIN_ITERATIONS = 3
// Upper limits stop a faulty or hostile server from freezing the browser.
const MAX_MEMORY_KIB = 256 * 1024
const MAX_ITERATIONS = 10
const MAX_PARALLELISM = 4

export function createKdfSettings(): KdfSettings {
  return {
    salt: toBase64Url(randomBytes(MIN_SALT_BYTES)),
    memoryKib: MIN_MEMORY_KIB,
    iterations: MIN_ITERATIONS,
    parallelism: 1,
  }
}

/**
 * Puts a password into one standard Unicode form, so it gives the same key
 * whichever device typed it. Nothing is trimmed or shortened.
 */
export function normalisePassword(password: string): string {
  return password.normalize('NFKC')
}

function inRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max
}

/** Checks settings received from the server. Throws if they are too weak or extreme. */
function readSalt(settings: KdfSettings): Bytes {
  const salt = fromBase64Url(settings.salt)
  if (
    salt.length < MIN_SALT_BYTES ||
    !inRange(settings.memoryKib, MIN_MEMORY_KIB, MAX_MEMORY_KIB) ||
    !inRange(settings.iterations, MIN_ITERATIONS, MAX_ITERATIONS) ||
    !inRange(settings.parallelism, 1, MAX_PARALLELISM)
  ) {
    throw new Error('Unsafe Argon2id settings')
  }
  return salt
}

const hkdf = (label: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: utf8(label) })

async function splitKey(secret: Bytes, loginLabel: string, unlockingLabel: string): Promise<DerivedKeys> {
  const source = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits', 'deriveKey'])
  const loginKey = await crypto.subtle.deriveBits(hkdf(loginLabel), source, 256)
  const unlockingKey = await crypto.subtle.deriveKey(
    hkdf(unlockingLabel),
    source,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  )
  return { loginKey: toBase64Url(new Uint8Array(loginKey)), unlockingKey }
}

/** The caller must overwrite the result after use. */
async function stretch(password: string, settings: KdfSettings): Promise<Bytes> {
  const salt = readSalt(settings)
  if (password.length === 0) throw new Error('Password is empty')
  return runArgon2id({
    password: utf8(normalisePassword(password)),
    salt,
    memoryKib: settings.memoryKib,
    iterations: settings.iterations,
    parallelism: settings.parallelism,
  })
}

export async function deriveKeysFromPassword(password: string, settings: KdfSettings): Promise<DerivedKeys> {
  const masterKey = await stretch(password, settings)
  try {
    return await splitKey(masterKey, 'password-manager/v1/login', 'password-manager/v1/unlock')
  } finally {
    masterKey.fill(0)
  }
}

/** The key for one export file. Its label keeps it apart from every key above. */
export async function deriveExportKey(passphrase: string, settings: KdfSettings): Promise<CryptoKey> {
  const secret = await stretch(passphrase, settings)
  try {
    const source = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
    const use = { name: 'AES-GCM', length: 256 }
    return await crypto.subtle.deriveKey(hkdf('password-manager/v1/export'), source, use, false, ['encrypt', 'decrypt'])
  } finally {
    secret.fill(0)
  }
}

/** The recovery key is already 120 random bits, so it does not need Argon2id. */
export async function deriveKeysFromRecoveryKey(recoveryKey: string): Promise<DerivedKeys> {
  const secret = decodeRecoveryKey(recoveryKey)
  try {
    return await splitKey(secret, 'password-manager/v1/recovery-login', 'password-manager/v1/recovery-unlock')
  } finally {
    secret.fill(0)
  }
}
