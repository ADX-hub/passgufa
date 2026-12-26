// The shapes sent between the browser and the API. Everything here is safe for
// the server to see: there is no password, recovery key or vault key.

export interface KdfSettings {
  salt: string
  memoryKib: number
  iterations: number
  parallelism: number
}

export interface Sealed {
  ciphertext: string
  iv: string
  cryptoVersion: number
}

export interface PasswordKeyData {
  kdf: KdfSettings
  loginKey: string
  wrappedVaultKey: Sealed
}

export interface RecoveryKeyData {
  recoveryLoginKey: string
  recoveryWrappedVaultKey: Sealed
}

export interface SignUpRequest extends PasswordKeyData, RecoveryKeyData {
  userId: string
  identifier: string
}

export interface SignUpStatus {
  open: boolean
}

export interface LoginRequest {
  identifier: string
  loginKey: string
}

export interface LoginResponse {
  userId: string
  wrappedVaultKey: Sealed
  recoveryConfirmed: boolean
}

export interface RecoveryStartRequest {
  identifier: string
  recoveryLoginKey: string
}

export interface RecoveryStartResponse {
  userId: string
  recoveryWrappedVaultKey: Sealed
}

export interface RecoveryFinishRequest extends PasswordKeyData {
  identifier: string
  recoveryLoginKey: string
  newRecovery: RecoveryKeyData
}

export interface ChangePasswordRequest extends PasswordKeyData {
  currentLoginKey: string
}

export interface NewRecoveryKeyRequest extends RecoveryKeyData {
  currentLoginKey: string
}

export interface DeleteAccountRequest {
  currentLoginKey: string
}

/** The most items one vault can hold, counting ones deleted in the last hour. */
export const MAX_ITEMS = 5000
/** The largest encrypted item the server accepts, in base64url characters. */
export const MAX_CIPHERTEXT_CHARACTERS = 64 * 1024
/** The most items that one request may create or update. */
export const MAX_SAVES = 200

export interface VaultItem {
  id: string
  revision: number
  sealed: Sealed
}

export interface VaultPage {
  items: VaultItem[]
  /** Pass this as `after` to get the next page. Null on the last page. */
  next: string | null
}

export type VaultChange =
  | { op: 'create'; id: string; sealed: Sealed }
  | { op: 'update'; id: string; revision: number; sealed: Sealed }
  | { op: 'delete'; id: string; revision: number }
  | { op: 'restore'; id: string; revision: number }

export type ApiErrorCode =
  | 'invalid_request'
  | 'wrong_origin'
  | 'too_large'
  | 'too_many_tries'
  | 'wrong_details'
  | 'identifier_taken'
  | 'sign_ups_closed'
  | 'signed_out'
  | 'conflict'
  | 'vault_full'
  | 'not_found'
  | 'server_error'
