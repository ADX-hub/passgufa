// Leaves out characters that are easy to confuse, such as l, 1, I, O and 0.
const LOWER = 'abcdefghijkmnpqrstuvwxyz'
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const DIGITS = '23456789'
const SYMBOLS = '!#%*+-=?'
const GROUPS = [LOWER, UPPER, DIGITS, SYMBOLS]
const ALL = GROUPS.join('')

const MIN_LENGTH = 12
const MAX_LENGTH = 128

function randomIndex(size: number): number {
  // Discard values that would make some characters slightly more likely.
  const limit = 256 - (256 % size)
  for (;;) {
    const [value] = crypto.getRandomValues(new Uint8Array(1))
    if (value < limit) return value % size
  }
}

/** Makes a random password with at least one character from every group. */
export function generatePassword(length = 20): string {
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) {
    throw new Error(`Password length must be ${MIN_LENGTH} to ${MAX_LENGTH}`)
  }
  for (;;) {
    let password = ''
    while (password.length < length) password += ALL[randomIndex(ALL.length)]
    // Starting again, rather than swapping characters in, keeps every result equally likely.
    if (GROUPS.every((group) => [...password].some((character) => group.includes(character)))) return password
  }
}
