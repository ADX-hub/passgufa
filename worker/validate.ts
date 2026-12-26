import {
  MAX_CIPHERTEXT_CHARACTERS,
  MAX_SAVES,
  type ChangePasswordRequest,
  type DeleteAccountRequest,
  type KdfSettings,
  type LoginRequest,
  type NewRecoveryKeyRequest,
  type RecoveryFinishRequest,
  type RecoveryKeyData,
  type RecoveryStartRequest,
  type Sealed,
  type SignUpRequest,
  type VaultChange,
} from '../shared/api.ts'
import { parseIdentifier, type Identifier } from '../shared/identifier.ts'
import { ApiError } from './errors.ts'

type Reader<T> = (value: unknown) => T

export const MAX_CHANGES = 5000

function invalid(): never {
  throw new ApiError('invalid_request', 400)
}

/** Reads an object with exactly these properties: none missing, none extra. */
function object<T>(readers: { [K in keyof T]: Reader<T[K]> }): Reader<T> {
  const names = Object.keys(readers) as (keyof T & string)[]
  return (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid()
    if (Object.keys(value).length !== names.length) invalid()
    const result = {} as T
    for (const name of names) {
      if (!Object.hasOwn(value, name)) invalid()
      result[name] = readers[name]((value as Record<string, unknown>)[name])
    }
    return result
  }
}

function exactly<const T>(expected: T): Reader<T> {
  return (value) => (value === expected ? expected : invalid())
}

/** Base64url text for an exact number of bytes, in its one standard spelling. */
function bytes(length: number): Reader<string> {
  const characters = Math.ceil((length * 4) / 3)
  return (value) => {
    if (typeof value !== 'string' || value.length !== characters || !isBase64Url(value)) invalid()
    return value
  }
}

const LAST_WITH_2_BYTES = /[AEIMQUYcgkosw048]$/
const LAST_WITH_1_BYTE = /[AQgw]$/

function isBase64Url(text: string): boolean {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return false
  const remainder = text.length % 4
  if (remainder === 0) return true
  if (remainder === 3) return LAST_WITH_2_BYTES.test(text)
  if (remainder === 2) return LAST_WITH_1_BYTE.test(text)
  return false
}

const uuid: Reader<string> = (value) =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
    ? value
    : invalid()

const revision: Reader<number> = (value) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : invalid()

const identifierText: Reader<string> = (value) =>
  typeof value === 'string' && value.length <= 100 ? value : invalid()

const key = bytes(32)
const iv = bytes(12)
const cryptoVersion = exactly(1)

const kdf = object<KdfSettings>({
  salt: bytes(16),
  memoryKib: exactly(65536),
  iterations: exactly(3),
  parallelism: exactly(1),
})

/** A 32-byte key plus the 16-byte AES-GCM check value. */
const wrappedKey = object<Sealed>({ ciphertext: bytes(48), iv, cryptoVersion })

/** Vault items are padded, so only certain sizes are possible. */
const itemCiphertext: Reader<string> = (value) => {
  if (typeof value !== 'string' || value.length > MAX_CIPHERTEXT_CHARACTERS || !isBase64Url(value)) invalid()
  const size = Math.floor((value.length * 3) / 4)
  if (size < 256 + 16 || (size - 16) % 256 !== 0) invalid()
  return value
}

const sealedItem = object<Sealed>({ ciphertext: itemCiphertext, iv, cryptoVersion })

const recoveryKeyData = object<RecoveryKeyData>({ recoveryLoginKey: key, recoveryWrappedVaultKey: wrappedKey })

export const readIdentifierRequest = object<{ identifier: string }>({ identifier: identifierText })

export const readSignUp = object<SignUpRequest>({
  userId: uuid,
  identifier: identifierText,
  kdf,
  loginKey: key,
  wrappedVaultKey: wrappedKey,
  recoveryLoginKey: key,
  recoveryWrappedVaultKey: wrappedKey,
})

export const readLogin = object<LoginRequest>({ identifier: identifierText, loginKey: key })

export const readRecoveryStart = object<RecoveryStartRequest>({ identifier: identifierText, recoveryLoginKey: key })

export const readRecoveryFinish = object<RecoveryFinishRequest>({
  identifier: identifierText,
  recoveryLoginKey: key,
  kdf,
  loginKey: key,
  wrappedVaultKey: wrappedKey,
  newRecovery: recoveryKeyData,
})

export const readChangePassword = object<ChangePasswordRequest>({
  currentLoginKey: key,
  kdf,
  loginKey: key,
  wrappedVaultKey: wrappedKey,
})

export const readNewRecoveryKey = object<NewRecoveryKeyRequest>({
  currentLoginKey: key,
  recoveryLoginKey: key,
  recoveryWrappedVaultKey: wrappedKey,
})

export const readDeleteAccount = object<DeleteAccountRequest>({ currentLoginKey: key })

export const readEmpty = object<Record<never, never>>({})

const changeReaders = {
  create: object({ op: exactly('create'), id: uuid, sealed: sealedItem }),
  update: object({ op: exactly('update'), id: uuid, revision, sealed: sealedItem }),
  delete: object({ op: exactly('delete'), id: uuid, revision }),
  restore: object({ op: exactly('restore'), id: uuid, revision }),
}

function readChange(value: unknown): VaultChange {
  const op = (value as { op?: unknown } | null)?.op
  if (op !== 'create' && op !== 'update' && op !== 'delete' && op !== 'restore') invalid()
  return changeReaders[op](value)
}

const readChangeList = object<{ changes: VaultChange[] }>({
  changes: (value) => {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CHANGES) invalid()
    return value.map(readChange)
  },
})

export function readVaultChanges(value: unknown): VaultChange[] {
  const { changes } = readChangeList(value)
  if (new Set(changes.map((change) => change.id)).size !== changes.length) invalid()
  if (changes.filter((change) => 'sealed' in change).length > MAX_SAVES) invalid()
  return changes
}

export function readItemId(value: string): string {
  return uuid(value)
}

/** For sign-up and login, where a badly formed name must be reported as such. */
export function requireIdentifier(text: string): Identifier {
  return parseIdentifier(text) ?? invalid()
}
