import { MAX_ITEMS, type VaultChange, type VaultItem } from '../../shared/api.ts'
import { RequestError } from '../account/requestError.ts'
import type { VaultServer } from '../vault/store.ts'

/**
 * Stands in for the real server in the demo. It follows the same rules, but
 * holds everything in this page's memory and has no way to send any of it.
 */
export function createMemoryServer(): VaultServer {
  const items = new Map<string, VaultItem & { deleted: boolean }>()

  function check(change: VaultChange): void {
    const item = items.get(change.id)
    const fits =
      change.op === 'create'
        ? item === undefined
        : item !== undefined && item.revision === change.revision && item.deleted === (change.op === 'restore')
    if (!fits) throw new RequestError('conflict')
  }

  return {
    page: async () => ({
      items: [...items.values()].filter((item) => !item.deleted).map(({ id, revision, sealed }) => ({ id, revision, sealed })),
      next: null,
    }),

    async change(changes) {
      const created = changes.filter(({ op }) => op === 'create').length
      if (created > 0 && items.size + created > MAX_ITEMS) throw new RequestError('vault_full')
      // All of it is checked first, so that either every change is made or none is.
      changes.forEach(check)
      for (const change of changes) {
        const { id } = change
        if (change.op === 'create') items.set(id, { id, revision: 1, sealed: change.sealed, deleted: false })
        else {
          const item = items.get(id)!
          const sealed = change.op === 'update' ? change.sealed : item.sealed
          items.set(id, { id, revision: item.revision + 1, sealed, deleted: change.op === 'delete' })
        }
      }
    },
  }
}
