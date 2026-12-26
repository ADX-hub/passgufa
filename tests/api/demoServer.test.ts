import { expect, it } from 'vitest'
import type { VaultChange, VaultPage } from '../../shared/api.ts'
import { RequestError } from '../../src/account/requestError.ts'
import { createMemoryServer } from '../../src/demo/memoryServer.ts'
import { errorCode, newUser, sealedItem } from './client.ts'

it('follows the same rules as the real server', async () => {
  const { browser } = await newUser()
  const demo = createMemoryServer()
  const [a, b, c] = Array.from({ length: 3 }, () => crypto.randomUUID() as string)
  const create = (id: string): VaultChange => ({ op: 'create', id, sealed: sealedItem() })
  const update = (id: string, revision: number): VaultChange => ({ op: 'update', id, revision, sealed: sealedItem() })
  const steps: VaultChange[][] = [
    [create(a), create(b)],
    [create(a)],
    // One that fails must stop the others with it.
    [create(c), update(a, 9)],
    [update(a, 1)],
    [update(a, 1)],
    [{ op: 'delete', id: a, revision: 2 }, { op: 'delete', id: b, revision: 1 }],
    [update(a, 3)],
    [create(a)],
    [{ op: 'restore', id: b, revision: 1 }],
    [{ op: 'restore', id: a, revision: 3 }],
    [{ op: 'restore', id: a, revision: 4 }],
    [{ op: 'delete', id: c, revision: 1 }],
    [update(a, 4), create(c)],
  ]
  const outcomes: string[] = []
  for (const changes of steps) {
    const response = await browser.post('/vault/changes', { changes })
    const real = response.ok ? 'saved' : await errorCode(response)
    const pretend = await demo.change(changes).then(() => 'saved', (error: RequestError) => error.code)
    expect(pretend, JSON.stringify(changes.map(({ op }) => op))).toBe(real)
    outcomes.push(real)
    const stored = ((await (await browser.get('/vault/items')).json()) as VaultPage).items
    const kept = (await demo.page(null)).items
    expect(kept.toSorted((x, y) => (x.id < y.id ? -1 : 1))).toEqual(stored)
  }
  expect(outcomes.filter((outcome) => outcome === 'saved')).toHaveLength(5)
})
