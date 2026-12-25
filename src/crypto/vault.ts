import { fromBase64Url, randomBytes, toBase64Url, utf8, type Bytes } from './bytes.ts'

export const CRYPTO_VERSION = 1

/** Encrypted data as it is stored on the server. */
export interface Sealed {
  ciphertext: string
  iv: string
  cryptoVersion: number
}

/** Which copy of the vault key this is. */
export type WrapPurpose = 'password' | 'recovery'

/** Whose item it is, and which one. */
export interface ItemAddress {
  userId: string
  itemId: string
}

const IV_BYTES = 12
const PADDING_STEP = 256
const LENGTH_BYTES = 4

/** Deliberately vague: it must not reveal why decryption failed. */
export class DecryptionError extends Error {
  constructor() {
    super('Could not decrypt')
    this.name = 'DecryptionError'
  }
}

/**
 * Context that AES-GCM checks but does not hide. Decryption fails if any part
 * differs. A JSON list keeps the parts separate, so they cannot run together.
 */
function additionalData(cryptoVersion: number, purpose: string, ids: string[]): Bytes {
  if (ids.some((id) => id.length === 0)) throw new Error('Missing ID')
  return utf8(JSON.stringify(['password-manager', cryptoVersion, purpose, ...ids]))
}

function wrapContext(cryptoVersion: number, purpose: WrapPurpose, userId: string): Bytes {
  return additionalData(cryptoVersion, `vault-key:${purpose}`, [userId])
}

function itemContext(cryptoVersion: number, address: ItemAddress): Bytes {
  return additionalData(cryptoVersion, 'vault-item', [address.userId, address.itemId])
}

function readSealed(sealed: Sealed): { ciphertext: Bytes; iv: Bytes } {
  if (sealed.cryptoVersion !== CRYPTO_VERSION) throw new DecryptionError()
  const iv = fromBase64Url(sealed.iv)
  if (iv.length !== IV_BYTES) throw new DecryptionError()
  return { ciphertext: fromBase64Url(sealed.ciphertext), iv }
}

// ---------- Vault key ----------

/**
 * Makes a new vault key. This copy can be exported, which wrapping needs.
 * Wrap it, then use the copy that `unwrapVaultKey` returns for everyday work.
 */
export function generateVaultKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
}

export async function wrapVaultKey(
  vaultKey: CryptoKey,
  unlockingKey: CryptoKey,
  userId: string,
  purpose: WrapPurpose,
): Promise<Sealed> {
  const iv = randomBytes(IV_BYTES)
  const wrapped = await crypto.subtle.wrapKey('raw', vaultKey, unlockingKey, {
    name: 'AES-GCM',
    iv,
    additionalData: wrapContext(CRYPTO_VERSION, purpose, userId),
  })
  return {
    ciphertext: toBase64Url(new Uint8Array(wrapped)),
    iv: toBase64Url(iv),
    cryptoVersion: CRYPTO_VERSION,
  }
}

async function openVaultKey(
  sealed: Sealed,
  unlockingKey: CryptoKey,
  userId: string,
  purpose: WrapPurpose,
  extractable: boolean,
): Promise<CryptoKey> {
  try {
    const { ciphertext, iv } = readSealed(sealed)
    return await crypto.subtle.unwrapKey(
      'raw',
      ciphertext,
      unlockingKey,
      { name: 'AES-GCM', iv, additionalData: wrapContext(sealed.cryptoVersion, purpose, userId) },
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['encrypt', 'decrypt'],
    )
  } catch {
    throw new DecryptionError()
  }
}

/** Opens the vault key for everyday use. The result cannot be exported. */
export function unwrapVaultKey(
  sealed: Sealed,
  unlockingKey: CryptoKey,
  userId: string,
  purpose: WrapPurpose,
): Promise<CryptoKey> {
  return openVaultKey(sealed, unlockingKey, userId, purpose, false)
}

/**
 * Wraps the same vault key with a different unlocking key, for a new password
 * or a new recovery key. Vault items do not need encrypting again.
 */
export async function rewrapVaultKey(
  current: { sealed: Sealed; unlockingKey: CryptoKey; purpose: WrapPurpose },
  next: { unlockingKey: CryptoKey; purpose: WrapPurpose },
  userId: string,
): Promise<Sealed> {
  const vaultKey = await openVaultKey(current.sealed, current.unlockingKey, userId, current.purpose, true)
  return wrapVaultKey(vaultKey, next.unlockingKey, userId, next.purpose)
}

// ---------- Vault items ----------

/** Adds the real length in front and zeros behind, up to the next 256-byte step. */
function pad(data: Bytes): Bytes {
  const size = Math.ceil((LENGTH_BYTES + data.length) / PADDING_STEP) * PADDING_STEP
  const padded = new Uint8Array(size)
  new DataView(padded.buffer).setUint32(0, data.length)
  padded.set(data, LENGTH_BYTES)
  return padded
}

function unpad(padded: Bytes): Bytes {
  const length = new DataView(padded.buffer).getUint32(0)
  if (length > padded.length - LENGTH_BYTES) throw new DecryptionError()
  return padded.subarray(LENGTH_BYTES, LENGTH_BYTES + length)
}

/** Encrypts any JSON value: a section, app, account or picture. */
export async function encryptItem(vaultKey: CryptoKey, address: ItemAddress, value: unknown): Promise<Sealed> {
  const json = JSON.stringify(value)
  if (json === undefined) throw new Error('Nothing to encrypt')
  const iv = randomBytes(IV_BYTES)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: itemContext(CRYPTO_VERSION, address) },
    vaultKey,
    pad(utf8(json)),
  )
  return {
    ciphertext: toBase64Url(new Uint8Array(ciphertext)),
    iv: toBase64Url(iv),
    cryptoVersion: CRYPTO_VERSION,
  }
}

/** The result is `unknown` on purpose: callers must check its shape. */
export async function decryptItem(vaultKey: CryptoKey, address: ItemAddress, sealed: Sealed): Promise<unknown> {
  try {
    const { ciphertext, iv } = readSealed(sealed)
    const padded = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: itemContext(sealed.cryptoVersion, address) },
      vaultKey,
      ciphertext,
    )
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unpad(new Uint8Array(padded))))
  } catch {
    throw new DecryptionError()
  }
}
