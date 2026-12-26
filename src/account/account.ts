import type { KdfSettings, Sealed } from '../../shared/api.ts'
import {
  createKdfSettings,
  deriveKeysFromPassword,
  deriveKeysFromRecoveryKey,
  type DerivedKeys,
} from '../crypto/keys.ts'
import { generateRecoveryKey } from '../crypto/recoveryKey.ts'
import { generateVaultKey, rewrapVaultKey, unwrapVaultKey, wrapVaultKey } from '../crypto/vault.ts'
import { api } from './api.ts'

/**
 * An unlocked account. It lives only in memory: locking or closing the page
 * drops it. The vault key in it can be used but never exported.
 */
export interface Unlocked {
  userId: string
  kdf: KdfSettings
  wrappedVaultKey: Sealed
  vaultKey: CryptoKey
}

/**
 * Makes a vault key and wraps it twice. The exportable copy exists only inside
 * this function. The caller gets the wrapped copies and must unwrap one.
 */
async function createWrappedVaultKeys(userId: string, password: DerivedKeys, recovery: DerivedKeys) {
  const exportable = await generateVaultKey()
  return {
    wrappedVaultKey: await wrapVaultKey(exportable, password.unlockingKey, userId, 'password'),
    recoveryWrappedVaultKey: await wrapVaultKey(exportable, recovery.unlockingKey, userId, 'recovery'),
  }
}

export async function signUp(
  identifier: string,
  password: string,
): Promise<{ unlocked: Unlocked; recoveryKey: string }> {
  const userId = crypto.randomUUID()
  const kdf = createKdfSettings()
  const recoveryKey = generateRecoveryKey()
  const passwordKeys = await deriveKeysFromPassword(password, kdf)
  const recoveryKeys = await deriveKeysFromRecoveryKey(recoveryKey)
  const wrapped = await createWrappedVaultKeys(userId, passwordKeys, recoveryKeys)

  // Open both copies before anything is saved, to be sure that they work.
  const vaultKey = await unwrapVaultKey(wrapped.wrappedVaultKey, passwordKeys.unlockingKey, userId, 'password')
  await unwrapVaultKey(wrapped.recoveryWrappedVaultKey, recoveryKeys.unlockingKey, userId, 'recovery')

  await api.signUp({
    userId,
    identifier,
    kdf,
    loginKey: passwordKeys.loginKey,
    recoveryLoginKey: recoveryKeys.loginKey,
    ...wrapped,
  })
  return { unlocked: { userId, kdf, wrappedVaultKey: wrapped.wrappedVaultKey, vaultKey }, recoveryKey }
}

export async function signIn(
  identifier: string,
  password: string,
): Promise<{ unlocked: Unlocked; recoveryConfirmed: boolean }> {
  const kdf = await api.params(identifier)
  const { loginKey, unlockingKey } = await deriveKeysFromPassword(password, kdf)
  const { userId, wrappedVaultKey, recoveryConfirmed } = await api.login({ identifier, loginKey })
  const vaultKey = await unwrapVaultKey(wrappedVaultKey, unlockingKey, userId, 'password')
  return { unlocked: { userId, kdf, wrappedVaultKey, vaultKey }, recoveryConfirmed }
}

export async function recover(
  identifier: string,
  oldRecoveryKey: string,
  newPassword: string,
): Promise<{ unlocked: Unlocked; recoveryKey: string }> {
  const oldKeys = await deriveKeysFromRecoveryKey(oldRecoveryKey)
  const { userId, recoveryWrappedVaultKey } = await api.startRecovery({
    identifier,
    recoveryLoginKey: oldKeys.loginKey,
  })

  const kdf = createKdfSettings()
  const recoveryKey = generateRecoveryKey()
  const passwordKeys = await deriveKeysFromPassword(newPassword, kdf)
  const recoveryKeys = await deriveKeysFromRecoveryKey(recoveryKey)
  const current = { sealed: recoveryWrappedVaultKey, unlockingKey: oldKeys.unlockingKey, purpose: 'recovery' } as const
  const forPassword = await rewrapVaultKey(
    current,
    { unlockingKey: passwordKeys.unlockingKey, purpose: 'password' },
    userId,
  )
  const forRecovery = await rewrapVaultKey(
    current,
    { unlockingKey: recoveryKeys.unlockingKey, purpose: 'recovery' },
    userId,
  )

  // Nothing is replaced on the server until both new copies are known to work.
  const vaultKey = await unwrapVaultKey(forPassword, passwordKeys.unlockingKey, userId, 'password')
  await unwrapVaultKey(forRecovery, recoveryKeys.unlockingKey, userId, 'recovery')

  await api.finishRecovery({
    identifier,
    recoveryLoginKey: oldKeys.loginKey,
    kdf,
    loginKey: passwordKeys.loginKey,
    wrappedVaultKey: forPassword,
    newRecovery: { recoveryLoginKey: recoveryKeys.loginKey, recoveryWrappedVaultKey: forRecovery },
  })
  return { unlocked: { userId, kdf, wrappedVaultKey: forPassword, vaultKey }, recoveryKey }
}

export async function changePassword(
  unlocked: Unlocked,
  currentPassword: string,
  newPassword: string,
): Promise<Unlocked> {
  const { userId } = unlocked
  const kdf = createKdfSettings()
  const currentKeys = await deriveKeysFromPassword(currentPassword, unlocked.kdf)
  const newKeys = await deriveKeysFromPassword(newPassword, kdf)
  const wrappedVaultKey = await rewrapVaultKey(
    { sealed: unlocked.wrappedVaultKey, unlockingKey: currentKeys.unlockingKey, purpose: 'password' },
    { unlockingKey: newKeys.unlockingKey, purpose: 'password' },
    userId,
  )
  const vaultKey = await unwrapVaultKey(wrappedVaultKey, newKeys.unlockingKey, userId, 'password')
  await api.changePassword(userId, {
    currentLoginKey: currentKeys.loginKey,
    kdf,
    loginKey: newKeys.loginKey,
    wrappedVaultKey,
  })
  return { userId, kdf, wrappedVaultKey, vaultKey }
}

/** Throws `DecryptionError` if the password is wrong. Returns the proof that the server asks for. */
export async function checkPassword({ userId, kdf, wrappedVaultKey }: Unlocked, password: string): Promise<string> {
  const { loginKey, unlockingKey } = await deriveKeysFromPassword(password, kdf)
  await unwrapVaultKey(wrappedVaultKey, unlockingKey, userId, 'password')
  return loginKey
}

/** Deletes the user and everything they stored. There is no undo. */
export async function deleteAccount({ userId }: Unlocked, currentLoginKey: string): Promise<void> {
  await api.deleteAccount(userId, { currentLoginKey })
}

/** Returns the new recovery key. The old one stops working. */
export async function replaceRecoveryKey(unlocked: Unlocked, currentPassword: string): Promise<string> {
  const { userId } = unlocked
  const recoveryKey = generateRecoveryKey()
  const currentKeys = await deriveKeysFromPassword(currentPassword, unlocked.kdf)
  const recoveryKeys = await deriveKeysFromRecoveryKey(recoveryKey)
  const recoveryWrappedVaultKey = await rewrapVaultKey(
    { sealed: unlocked.wrappedVaultKey, unlockingKey: currentKeys.unlockingKey, purpose: 'password' },
    { unlockingKey: recoveryKeys.unlockingKey, purpose: 'recovery' },
    userId,
  )
  await unwrapVaultKey(recoveryWrappedVaultKey, recoveryKeys.unlockingKey, userId, 'recovery')
  await api.newRecoveryKey(userId, {
    currentLoginKey: currentKeys.loginKey,
    recoveryLoginKey: recoveryKeys.loginKey,
    recoveryWrappedVaultKey,
  })
  return recoveryKey
}
