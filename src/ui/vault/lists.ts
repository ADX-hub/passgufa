export const countAccounts = (count: number) => `${count} ${count === 1 ? 'account' : 'accounts'}`

/** Returns a copy with one item moved a step. */
export function moved<T>(list: T[], from: number, step: -1 | 1): T[] {
  const copy = [...list]
  const [item] = copy.splice(from, 1)
  copy.splice(from + step, 0, item)
  return copy
}
