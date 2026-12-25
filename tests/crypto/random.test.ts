import { describe, expect, it } from 'vitest'
import { fromBase64Url, toBase64Url } from '../../src/crypto/bytes.ts'
import { generatePassword } from '../../src/crypto/passwordGenerator.ts'
import { decodeRecoveryKey, encodeRecoveryKey, generateRecoveryKey } from '../../src/crypto/recoveryKey.ts'

describe('recovery key text', () => {
  it('has 6 groups of 4 clear characters and never repeats', () => {
    const keys = Array.from({ length: 1000 }, generateRecoveryKey)
    for (const key of keys) expect(key).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('keeps all 120 bits', () => {
    expect(encodeRecoveryKey(new Uint8Array(15))).toBe('0000-0000-0000-0000-0000-0000')
    expect(encodeRecoveryKey(new Uint8Array(15).fill(255))).toBe('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ')
    for (let bit = 0; bit < 120; bit++) {
      const bytes = new Uint8Array(15)
      bytes[bit >> 3] = 128 >> (bit & 7)
      expect(decodeRecoveryKey(encodeRecoveryKey(bytes))).toEqual(bytes)
    }
  })

  it('forgives small letters, spacing and look-alike characters', () => {
    const expected = decodeRecoveryKey('1010-M9XF-4TRA-W8HN-3VCE-5DJP')
    expect(decodeRecoveryKey(' iOlo m9xf 4tra w8hn 3vce 5djp ')).toEqual(expected)
    expect(decodeRecoveryKey('1010M9XF4TRAW8HN3VCE5DJP')).toEqual(expected)
  })

  it.each(['', '7KQ2', '7KQ2-M9XF-4TRA-W8HN-3VCE-5DJPP', '7KQ2-M9XF-4TRA-W8HN-3VCE-5DJU'])('refuses "%s"', (text) => {
    expect(() => decodeRecoveryKey(text)).toThrow('Invalid recovery key')
  })
})

describe('password generator', () => {
  const passwords = Array.from({ length: 5000 }, () => generatePassword())

  it('makes different 20-character passwords with every kind of character', () => {
    for (const password of passwords) {
      expect(password).toMatch(/^[A-Za-z0-9!#%*+\-=?]{20}$/)
      for (const kind of [/[a-z]/, /[A-Z]/, /[0-9]/, /[!#%*+\-=?]/]) expect(password).toMatch(kind)
      expect(password).not.toMatch(/[lIO01]/)
    }
    expect(new Set(passwords).size).toBe(passwords.length)
  })

  it('uses all characters about equally', () => {
    const counts = new Map<string, number>()
    for (const character of passwords.join('')) counts.set(character, (counts.get(character) ?? 0) + 1)
    expect(counts.size).toBe(64)
    // About 1,560 each on average. The limits are wide enough that chance will not break the test.
    for (const count of counts.values()) {
      expect(count).toBeGreaterThan(1200)
      expect(count).toBeLessThan(2000)
    }
  })

  it('accepts sensible lengths only', () => {
    expect(generatePassword(12)).toHaveLength(12)
    expect(generatePassword(128)).toHaveLength(128)
    for (const length of [0, 11, 129, 15.5, NaN]) expect(() => generatePassword(length)).toThrow()
  })
})

describe('base64url', () => {
  it('returns every length unchanged', () => {
    for (let length = 0; length < 70; length++) {
      const bytes = crypto.getRandomValues(new Uint8Array(length))
      expect(fromBase64Url(toBase64Url(bytes))).toEqual(bytes)
      expect(toBase64Url(bytes)).toBe(Buffer.from(bytes).toString('base64url'))
    }
  })

  it('refuses invalid text', () => {
    for (const text of ['a', 'ab=', 'a+b/', 'a b']) expect(() => fromBase64Url(text)).toThrow()
  })
})
