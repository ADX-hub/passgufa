import { describe, expect, it } from 'vitest'
import { normalisePassword } from '../../src/crypto/keys.ts'
import { expectedLoginKey, loginKey } from './helpers.ts'

describe('NFKC normalising', () => {
  const composed = 'caf\u00e9 fake password'
  const decomposed = 'cafe\u0301 fake password'

  it('gives the same key for different ways of typing the same letters', async () => {
    expect(decomposed).not.toBe(composed)
    const key = await loginKey(composed)
    expect(await loginKey(decomposed)).toBe(key)
    expect(key).toBe(expectedLoginKey(composed))
  })

  it('treats compatibility forms as their ordinary letters', async () => {
    // Full-width letters and digits, and the joined "fi" character.
    const plain = await loginKey('Fake123 file password')
    expect(await loginKey('\uff26\uff41\uff4b\uff45\uff11\uff12\uff13 \ufb01le password')).toBe(plain)
  })

  it('works for Indian scripts', () => {
    // The letter qa: one character, or ka followed by a nukta dot.
    expect(normalisePassword('\u0958')).toBe(normalisePassword('\u0915\u093c'))
  })
})

describe('never trims or shortens', () => {
  it('counts spaces, tabs and new lines at either end', async () => {
    const versions = ['fake password', ' fake password', 'fake password ', 'fake password\t', 'fake password\n']
    for (const version of versions) expect(normalisePassword(version)).toBe(version)
    const keys = await Promise.all(versions.map((version) => loginKey(version)))
    expect(new Set(keys).size).toBe(versions.length)
  })

  it('uses every character of very long passwords', async () => {
    const long = 'fake long password '.repeat(600)
    const key = await loginKey(long + 'a')
    expect(await loginKey(long + 'b')).not.toBe(key)
    expect(key).toBe(expectedLoginKey(long + 'a'))
  })

  it('does not stop at a zero character', async () => {
    expect(await loginKey('fake\0password-one')).not.toBe(await loginKey('fake\0password-two'))
  })
})
