import { createDecipheriv, hkdfSync } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { fromBase64Url, toBase64Url } from '../../src/crypto/bytes.ts'
import { deriveKeysFromRecoveryKey } from '../../src/crypto/keys.ts'
import { decodeRecoveryKey, generateRecoveryKey } from '../../src/crypto/recoveryKey.ts'
import {
  CRYPTO_VERSION,
  decryptItem,
  DecryptionError,
  encryptItem,
  generateVaultKey,
  rewrapVaultKey,
  unwrapVaultKey,
  wrapVaultKey,
  type Sealed,
} from '../../src/crypto/vault.ts'

const address = { userId: 'user-1', itemId: 'item-1' }
const account = {
  kind: 'account',
  name: 'Personal',
  fields: [{ id: 'f1', type: 'password', value: 'Demo-Only-Pass-1 \u{1f511} \u0928\u092e\u0938\u094d\u0924\u0947' }],
}

// Recovery keys stand in for passwords here, because they skip the slow Argon2id step.
const recoveryKey = generateRecoveryKey()
let vaultKey: CryptoKey
let unlockingKey: CryptoKey
let otherUnlockingKey: CryptoKey

beforeAll(async () => {
  vaultKey = await generateVaultKey()
  unlockingKey = (await deriveKeysFromRecoveryKey(recoveryKey)).unlockingKey
  otherUnlockingKey = (await deriveKeysFromRecoveryKey(generateRecoveryKey())).unlockingKey
})

function flipBit(text: string, position: number): string {
  const bytes = fromBase64Url(text)
  bytes[position < 0 ? bytes.length + position : position] ^= 1
  return toBase64Url(bytes)
}

/** Opens sealed data with Node's own AES, spelling out the expected additional data. */
function openWithNode(key: Uint8Array, sealed: Sealed, additional: unknown[]): Buffer {
  const data = Buffer.from(sealed.ciphertext, 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64url'))
  decipher.setAAD(Buffer.from(JSON.stringify(additional)))
  decipher.setAuthTag(data.subarray(-16))
  return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()])
}

describe('wrapped vault key', () => {
  it('opens with the right key and can then read items', async () => {
    const item = await encryptItem(vaultKey, address, account)
    const wrapped = await wrapVaultKey(vaultKey, unlockingKey, 'user-1', 'password')
    const opened = await unwrapVaultKey(wrapped, unlockingKey, 'user-1', 'password')
    expect(await decryptItem(opened, address, item)).toEqual(account)
    expect(opened.extractable).toBe(false)
  })

  it.each(['password', 'recovery'] as const)('binds user ID, %s purpose and crypto_version', async (purpose) => {
    const wrapped = await wrapVaultKey(vaultKey, unlockingKey, 'user-1', purpose)
    const key = new Uint8Array(
      hkdfSync('sha256', decodeRecoveryKey(recoveryKey), '', 'password-manager/v1/recovery-unlock', 32),
    )
    const raw = Buffer.from(await crypto.subtle.exportKey('raw', vaultKey))

    expect(openWithNode(key, wrapped, ['password-manager', 1, `vault-key:${purpose}`, 'user-1'])).toEqual(raw)
    const wrong = [
      ['password-manager', 2, `vault-key:${purpose}`, 'user-1'],
      ['password-manager', 1, 'vault-key:other', 'user-1'],
      ['password-manager', 1, `vault-key:${purpose}`, 'user-2'],
    ]
    for (const additional of wrong) expect(() => openWithNode(key, wrapped, additional)).toThrow()
  })

  it('refuses the wrong key, user, purpose or version', async () => {
    const wrapped = await wrapVaultKey(vaultKey, unlockingKey, 'user-1', 'password')
    const attempts = [
      () => unwrapVaultKey(wrapped, otherUnlockingKey, 'user-1', 'password'),
      () => unwrapVaultKey(wrapped, unlockingKey, 'user-2', 'password'),
      () => unwrapVaultKey(wrapped, unlockingKey, 'user-1', 'recovery'),
      () => unwrapVaultKey({ ...wrapped, cryptoVersion: 2 }, unlockingKey, 'user-1', 'password'),
    ]
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow(DecryptionError)
  })

  it('refuses altered data', async () => {
    const wrapped = await wrapVaultKey(vaultKey, unlockingKey, 'user-1', 'password')
    for (const changed of [
      { ...wrapped, ciphertext: flipBit(wrapped.ciphertext, 0) },
      { ...wrapped, ciphertext: flipBit(wrapped.ciphertext, -1) },
      { ...wrapped, iv: flipBit(wrapped.iv, 0) },
    ]) {
      await expect(unwrapVaultKey(changed, unlockingKey, 'user-1', 'password')).rejects.toThrow(DecryptionError)
    }
  })

  it('can be rewrapped for a new password without changing the items', async () => {
    const item = await encryptItem(vaultKey, address, account)
    const old = await wrapVaultKey(vaultKey, unlockingKey, 'user-1', 'recovery')
    const renewed = await rewrapVaultKey(
      { sealed: old, unlockingKey, purpose: 'recovery' },
      { unlockingKey: otherUnlockingKey, purpose: 'password' },
      'user-1',
    )
    const opened = await unwrapVaultKey(renewed, otherUnlockingKey, 'user-1', 'password')
    expect(await decryptItem(opened, address, item)).toEqual(account)
    await expect(unwrapVaultKey(renewed, unlockingKey, 'user-1', 'password')).rejects.toThrow(DecryptionError)
  })
})

describe('vault items', () => {
  it('comes back exactly as saved', async () => {
    for (const value of [account, {}, '', 'x'.repeat(50_000), ['a', 1, null, true]]) {
      expect(await decryptItem(vaultKey, address, await encryptItem(vaultKey, address, value))).toEqual(value)
    }
  })

  it('binds user ID, item ID and crypto_version', async () => {
    const item = await encryptItem(vaultKey, address, account)
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', vaultKey))
    const plain = openWithNode(raw, item, ['password-manager', 1, 'vault-item', 'user-1', 'item-1'])
    expect(JSON.parse(plain.subarray(4, 4 + plain.readUInt32BE(0)).toString())).toEqual(account)
    expect(() => openWithNode(raw, item, ['password-manager', 2, 'vault-item', 'user-1', 'item-1'])).toThrow()
  })

  it('refuses swapped items, other users, other keys and other versions', async () => {
    const item = await encryptItem(vaultKey, address, account)
    const otherVaultKey = await generateVaultKey()
    const attempts = [
      () => decryptItem(vaultKey, { ...address, itemId: 'item-2' }, item),
      () => decryptItem(vaultKey, { ...address, userId: 'user-2' }, item),
      () => decryptItem(otherVaultKey, address, item),
      () => decryptItem(vaultKey, address, { ...item, cryptoVersion: 2 }),
    ]
    for (const attempt of attempts) await expect(attempt()).rejects.toThrow(DecryptionError)
  })

  it('keeps joined IDs apart', async () => {
    const item = await encryptItem(vaultKey, { userId: 'ab', itemId: 'c' }, account)
    await expect(decryptItem(vaultKey, { userId: 'a', itemId: 'bc' }, item)).rejects.toThrow(DecryptionError)
  })

  it('refuses altered, shortened or nonsense data', async () => {
    const item = await encryptItem(vaultKey, address, account)
    for (const changed of [
      { ...item, ciphertext: flipBit(item.ciphertext, 0) },
      { ...item, ciphertext: flipBit(item.ciphertext, -1) },
      { ...item, ciphertext: item.ciphertext.slice(0, 40) },
      { ...item, ciphertext: '' },
      { ...item, ciphertext: 'not base64!' },
      { ...item, iv: flipBit(item.iv, 0) },
      { ...item, iv: '' },
    ]) {
      await expect(decryptItem(vaultKey, address, changed)).rejects.toThrow(DecryptionError)
    }
  })

  it('never repeats an IV, even when saving the same item again', async () => {
    const saves = await Promise.all(Array.from({ length: 5000 }, () => encryptItem(vaultKey, address, 'same')))
    expect(new Set(saves.map((save) => save.iv)).size).toBe(saves.length)
    expect(new Set(saves.map((save) => save.ciphertext)).size).toBe(saves.length)
    expect(fromBase64Url(saves[0].iv)).toHaveLength(12)
  })

  it('hides small differences in length', async () => {
    const size = async (value: string) =>
      fromBase64Url((await encryptItem(vaultKey, address, value)).ciphertext).length
    expect(await size('a')).toBe(256 + 16)
    expect(await size('a'.repeat(200))).toBe(256 + 16)
    expect(await size('a'.repeat(250))).toBe(256 + 16) // 4 + 2 quotes + 250 fills one step exactly
    expect(await size('a'.repeat(251))).toBe(512 + 16)
  })

  it('stores nothing readable', async () => {
    const stored = JSON.stringify(await encryptItem(vaultKey, address, account))
    const decoded = Buffer.from(JSON.parse(stored).ciphertext, 'base64url').toString('latin1')
    for (const secret of ['Personal', 'Demo-Only-Pass-1', 'account']) {
      expect(stored).not.toContain(secret)
      expect(decoded).not.toContain(secret)
    }
    expect(JSON.parse(stored).cryptoVersion).toBe(CRYPTO_VERSION)
  })
})
