import { hkdfSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { computeArgon2id } from '../../src/crypto/argon2Core.ts'
import { fromBase64Url, toBase64Url, utf8 } from '../../src/crypto/bytes.ts'
import { createKdfSettings, deriveKeysFromPassword, deriveKeysFromRecoveryKey } from '../../src/crypto/keys.ts'
import { decodeRecoveryKey } from '../../src/crypto/recoveryKey.ts'
import { expectedLoginKey, loginKey, settings } from './helpers.ts'

describe('Argon2id', () => {
  it('matches the published reference result', async () => {
    // From the test suite of the official Argon2 reference code.
    const key = await computeArgon2id({
      password: utf8('password'),
      salt: utf8('somesalt'),
      memoryKib: 65536,
      iterations: 2,
      parallelism: 1,
    })
    expect(Buffer.from(key).toString('hex')).toBe('09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7')
  })

  it('uses 64 MiB, 3 iterations and a new 16-byte salt each time', () => {
    const first = createKdfSettings()
    expect(first).toMatchObject({ memoryKib: 65536, iterations: 3, parallelism: 1 })
    expect(fromBase64Url(first.salt)).toHaveLength(16)
    expect(createKdfSettings().salt).not.toBe(first.salt)
  })
})

describe('password keys', () => {
  it("matches Node's own Argon2id and HKDF", async () => {
    expect(await loginKey('fake correct horse battery')).toBe(expectedLoginKey('fake correct horse battery'))
  })

  it('changes completely with a different password or salt', async () => {
    const base = await loginKey('fake correct horse battery')
    expect(await loginKey('fake correct horse batterz')).not.toBe(base)
    expect(await loginKey('fake correct horse battery', createKdfSettings())).not.toBe(base)
  })

  it('keeps the unlocking key inside the browser', async () => {
    const { unlockingKey } = await deriveKeysFromPassword('fake correct horse battery', settings)
    expect(unlockingKey.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', unlockingKey)).rejects.toThrow()
  })

  it.each([
    ['less memory', { memoryKib: 65535 }],
    ['fewer iterations', { iterations: 2 }],
    ['a short salt', { salt: toBase64Url(utf8('only-15-bytes!!')) }],
    ['no lanes', { parallelism: 0 }],
    ['extreme memory', { memoryKib: 4 * 1024 * 1024 }],
    ['extreme iterations', { iterations: 1000 }],
    ['a setting that is not a number', { memoryKib: NaN }],
  ])('refuses %s', async (_name, change) => {
    await expect(loginKey('fake correct horse battery', { ...settings, ...change })).rejects.toThrow('Unsafe')
  })

  it('refuses an empty password', async () => {
    await expect(loginKey('')).rejects.toThrow('empty')
  })
})

describe('recovery keys', () => {
  const recoveryKey = '7KQ2-M9XF-4TRA-W8HN-3VCE-5DJP'

  it("matches Node's own HKDF", async () => {
    const { loginKey: key, unlockingKey } = await deriveKeysFromRecoveryKey(recoveryKey)
    const expected = hkdfSync('sha256', decodeRecoveryKey(recoveryKey), '', 'password-manager/v1/recovery-login', 32)
    expect(key).toBe(Buffer.from(expected).toString('base64url'))
    expect(unlockingKey.extractable).toBe(false)
  })
})
