const encoder = new TextEncoder()

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

export function randomToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
}

export async function sha256(text: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))))
}

export async function hmac(secret: string, text: string): Promise<Uint8Array> {
  if (secret.length < 32) throw new Error('SERVER_SECRET is missing or too short')
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)))
}

export async function hmacText(secret: string, text: string): Promise<string> {
  return toBase64Url(await hmac(secret, text))
}

/** A made-up salt for unknown names. It is always the same for the same name. */
export async function fakeSalt(secret: string, identifier: string): Promise<string> {
  return toBase64Url((await hmac(secret, `fake-salt:${identifier}`)).subarray(0, 16))
}

/**
 * Checks a key against its stored hash, taking the same time wherever they
 * differ. With no stored hash (an unknown name) it still does the same work.
 */
export async function matchesHash(key: string, storedHash: string | undefined): Promise<boolean> {
  const actual = encoder.encode(await sha256(key))
  const expected = encoder.encode(storedHash ?? 'A'.repeat(actual.length))
  if (expected.length !== actual.length) return false
  const same = crypto.subtle.timingSafeEqual(actual, expected)
  return same && storedHash !== undefined
}
