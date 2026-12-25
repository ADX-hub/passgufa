export type IdentifierType = 'username' | 'phone'

export interface Identifier {
  type: IdentifierType
  /** The one stored form: a lower-case username or an international phone number. */
  value: string
}

/**
 * Turns what someone typed into its stored form, or null if it is not valid.
 * Used by both the browser and the server, so they always agree.
 */
export function parseIdentifier(input: string): Identifier | null {
  if (input.length > 100) return null
  const text = input.normalize('NFKC').trim()

  // Usernames need at least one letter, so anything without one is a phone number.
  if (/^[+\d\s().-]+$/.test(text)) {
    const compact = text.replace(/[\s().-]/g, '')
    if (/^[6-9]\d{9}$/.test(compact)) return { type: 'phone', value: `+91${compact}` }
    if (/^\+[1-9]\d{6,14}$/.test(compact)) return { type: 'phone', value: compact }
    return null
  }

  const username = text.toLowerCase()
  if (/^[a-z0-9._-]{3,32}$/.test(username)) return { type: 'username', value: username }
  return null
}
