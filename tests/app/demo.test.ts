import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo, sampleItems } from '../../src/demo/demo.ts'
import { readItems } from '../../src/vault/transfer.ts'
import { treeOf } from '../../src/vault/tree.ts'

afterEach(() => vi.unstubAllGlobals())

describe('the demo', () => {
  it('has a complete vault with only obviously made-up data', () => {
    const items = sampleItems()
    expect(readItems({ items })).toHaveLength(items.length)
    for (const { value } of items) {
      if (value.kind !== 'account') continue
      for (const field of value.fields) {
        if (field.type === 'email') expect(field.value).toMatch(/@example\.com$/)
        if (field.type === 'password') expect(field.value).toMatch(/^Not-A-Real-Pass-\d$/)
        if (field.type === 'website') expect(field.value).toBe('https://example.com')
        // A number from the range set aside for films and examples.
        if (field.type === 'phone') expect(field.value).toMatch(/555 01\d\d$/)
      }
    }
  })

  it('starts afresh each time and never uses the network', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const first = await createDemo()
    const { sections } = treeOf(first.getState().entries)
    expect(sections.map(({ entry }) => entry.value.name)).toEqual(['Social media', 'Work', 'Fun and shopping'])
    const deleted = await first.remove(sections[0].entry.id)
    expect(treeOf(first.getState().entries).sections).toHaveLength(2)
    await first.restore(deleted)
    expect(treeOf(first.getState().entries).sections).toHaveLength(3)
    await first.remove(sections[0].entry.id)

    const second = await createDemo()
    expect(treeOf(second.getState().entries).sections).toHaveLength(3)
    expect([...second.getState().entries.keys()].some((id) => first.getState().entries.has(id))).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('has no code that could send or save anything', () => {
    for (const file of readdirSync('src/demo')) {
      const code = readFileSync(`src/demo/${file}`, 'utf8')
      expect(code, file).not.toMatch(/fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|postMessage|import\(/)
      // From the account code, only the kind of error that it uses.
      const account = [...code.matchAll(/from '([^']*account[^']*)'/g)].map(([, path]) => path)
      expect(account.filter((path) => path !== '../account/requestError.ts'), file).toEqual([])
    }
  })
})
