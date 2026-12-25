import type { Identifier } from '../../shared/identifier.ts'
import { normalisePassword } from '../crypto/keys.ts'

const MIN_CHARACTERS = 12
const MIN_DIFFERENT_CHARACTERS = 5

let commonPasswords: Promise<Set<string>> | undefined

/** The list is part of the app and loads only when someone chooses a password. */
function loadCommonPasswords(): Promise<Set<string>> {
  commonPasswords ??= import('./commonPasswords.txt?raw').then((file) => new Set(file.default.split(/\r?\n/)))
  // A failed download must not be remembered, or every later try would fail too.
  commonPasswords.catch(() => (commonPasswords = undefined))
  return commonPasswords
}

function containsIdentifier(password: string, identifier: Identifier): boolean {
  if (identifier.type === 'username') return password.includes(identifier.value)
  // Ignore anything between digits, and match with or without the country code.
  const digits = identifier.value.slice(1)
  const local = digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : digits
  return password.replace(/\D/g, '').includes(local)
}

/** Returns what is wrong with a new password, or null if it is fine. */
export async function findPasswordProblem(password: string, identifier: Identifier | null): Promise<string | null> {
  const normalised = normalisePassword(password)
  if ([...normalised].length < MIN_CHARACTERS) return 'Use at least 12 characters for your password.'

  const lower = normalised.toLowerCase()
  if (identifier !== null && containsIdentifier(lower, identifier)) {
    return identifier.type === 'phone'
      ? "Your password can't contain your phone number."
      : "Your password can't contain your username."
  }
  if (new Set(lower).size < MIN_DIFFERENT_CHARACTERS || (await loadCommonPasswords()).has(lower)) {
    return 'That password is too common. Try a few random words.'
  }
  return null
}
