export const CLEAR_AFTER_MS = 30_000

/**
 * Copies text, and tries to clear a copied secret 30 seconds later. Browsers
 * refuse while the app is in the background, so it tries again on return.
 */
export function createClipboard(write: (text: string) => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let overdue = false

  async function clear(): Promise<void> {
    overdue = false
    try {
      // A space, because some browsers ignore an empty copy.
      await write(' ')
    } catch {
      overdue = true
    }
  }

  return {
    async copy(text: string, isSecret: boolean): Promise<void> {
      await write(text)
      // Anything copied before has now been replaced.
      clearTimeout(timer)
      overdue = false
      if (isSecret) timer = setTimeout(clear, CLEAR_AFTER_MS)
    },
    /** Call when the user comes back to the app. */
    returned(): void {
      if (overdue) void clear()
    },
  }
}
