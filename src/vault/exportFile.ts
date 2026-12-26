import { fromBase64Url, randomBytes, toBase64Url, utf8, type Bytes } from '../crypto/bytes.ts'
import { createKdfSettings, deriveExportKey, type KdfSettings } from '../crypto/keys.ts'
import { DecryptionError, pad, unpad } from '../crypto/vault.ts'
import { hasExactly } from './model.ts'
import { UserError } from './userError.ts'

// An export file is one line of readable settings, then the encrypted part.
// The line is bound into the encryption, so changing any of it is noticed.

const FORMAT = 'password-manager-export'
const VERSION = 1
const IV_BYTES = 12
const MAX_HEADER_BYTES = 1000
const NEW_LINE = 10
export const MAX_EXPORT_BYTES = 100 * 1024 * 1024

interface Header {
  format: string
  version: number
  kdf: KdfSettings
  iv: string
}

export async function encryptExport(passphrase: string, value: unknown): Promise<Bytes> {
  const kdf = createKdfSettings()
  const iv = randomBytes(IV_BYTES)
  const header = utf8(`${JSON.stringify({ format: FORMAT, version: VERSION, kdf, iv: toBase64Url(iv) } satisfies Header)}\n`)
  const data = pad(utf8(JSON.stringify(value)))
  if (data.length > MAX_EXPORT_BYTES - MAX_HEADER_BYTES) throw new UserError('Your vault is too big to export as one file.')
  const key = await deriveExportKey(passphrase, kdf)
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, data)
  const file = new Uint8Array(header.length + encrypted.byteLength)
  file.set(header)
  file.set(new Uint8Array(encrypted), header.length)
  return file
}

function isBytes(value: unknown, length: number): boolean {
  try {
    return typeof value === 'string' && fromBase64Url(value).length === length
  } catch {
    return false
  }
}

/** Only the exact settings this version writes are accepted, never weaker or slower ones. */
function readHeader(line: Bytes): Header | null {
  let header: unknown
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line))
  } catch {
    return null
  }
  const expected = createKdfSettings()
  const { format, version } = (header ?? {}) as { format?: unknown; version?: unknown }
  if (format !== FORMAT) return null
  if (typeof version === 'number' && version > VERSION) {
    throw new UserError('This file was made by a newer version of this app. Update the app, then try again.')
  }
  const fits = hasExactly(header, {
    format: (value) => value === FORMAT,
    version: (value) => value === VERSION,
    kdf: (value) =>
      hasExactly(value, {
        salt: (salt) => isBytes(salt, 16),
        memoryKib: (memory) => memory === expected.memoryKib,
        iterations: (iterations) => iterations === expected.iterations,
        parallelism: (lanes) => lanes === expected.parallelism,
      }),
    iv: (iv) => isBytes(iv, IV_BYTES),
  })
  return fits ? (header as Header) : null
}

/**
 * Throws `DecryptionError` for a wrong passphrase or a damaged file, as those
 * cannot be told apart. The result must still be checked with `readItems`.
 */
export async function decryptExport(passphrase: string, file: Bytes): Promise<unknown> {
  const end = file.subarray(0, MAX_HEADER_BYTES).indexOf(NEW_LINE)
  const header = end === -1 ? null : readHeader(file.subarray(0, end))
  if (header === null) throw new UserError("This isn't an export file from this app, or it's damaged. Nothing was changed.")
  const key = await deriveExportKey(passphrase, header.kdf)
  try {
    const data = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(header.iv), additionalData: file.subarray(0, end + 1) },
      key,
      file.subarray(end + 1),
    )
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unpad(new Uint8Array(data))))
  } catch {
    throw new DecryptionError()
  }
}
