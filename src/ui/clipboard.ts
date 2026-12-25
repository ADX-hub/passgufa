import { createClipboard } from '../vault/clipboard.ts'

// Lives outside the screens, so a password is still cleared after leaving or locking.
export const clipboard = createClipboard((text) => navigator.clipboard.writeText(text))
window.addEventListener('focus', () => clipboard.returned())
