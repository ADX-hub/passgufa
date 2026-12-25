import { randomBytes, type Bytes } from './bytes.ts'

// Crockford base32: leaves out I, L, O and U, which are easy to misread.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const KEY_BYTES = 15 // 120 bits, exactly 24 characters
const KEY_CHARACTERS = 24

/** Makes a random recovery key, such as "7KQ2-M9XF-4TRA-W8HN-3VCE-5DJP". */
export function generateRecoveryKey(): string {
  return encodeRecoveryKey(randomBytes(KEY_BYTES))
}

export function encodeRecoveryKey(bytes: Bytes): string {
  if (bytes.length !== KEY_BYTES) throw new Error('A recovery key needs 15 bytes')
  let text = ''
  let buffer = 0
  let bits = 0
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      text += ALPHABET[(buffer >> bits) & 31]
    }
    buffer &= (1 << bits) - 1
  }
  return text.match(/.{4}/g)!.join('-')
}

/** Accepts small letters, missing or extra dashes and spaces, and O, I or L typed for 0 or 1. */
export function decodeRecoveryKey(text: string): Bytes {
  const characters = text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replaceAll('O', '0')
    .replace(/[IL]/g, '1')
  if (characters.length !== KEY_CHARACTERS) throw new Error('Invalid recovery key')

  const bytes = new Uint8Array(KEY_BYTES)
  let buffer = 0
  let bits = 0
  let index = 0
  for (const character of characters) {
    const value = ALPHABET.indexOf(character)
    if (value < 0) throw new Error('Invalid recovery key')
    buffer = (buffer << 5) | value
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes[index++] = buffer >> bits
      buffer &= (1 << bits) - 1
    }
  }
  return bytes
}
