/**
 * The address to open, or null if it must not be opened. Only http and https
 * are allowed, so a saved `javascript:` or `data:` link can never run.
 */
export function safeWebsite(value: string): string | null {
  const text = value.trim()
  if (!/^https?:\/\//i.test(text)) return null
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}
