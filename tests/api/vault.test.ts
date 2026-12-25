import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import type { VaultPage } from '../../shared/api.ts'
import { Browser, errorCode, newUser, randomText, sealedItem } from './client.ts'

const change = (browser: Browser, ...changes: unknown[]) => browser.post('/vault/changes', { changes })

async function userWithItem() {
  const { browser, body } = await newUser()
  const id = crypto.randomUUID()
  const sealed = sealedItem()
  expect((await change(browser, { op: 'create', id, sealed })).status).toBe(200)
  return { browser, id, sealed, userId: body.userId }
}

describe('vault items', () => {
  it('can be created, updated, deleted and restored', async () => {
    const { browser, id, sealed } = await userWithItem()
    expect(await browser.items()).toEqual([{ id, revision: 1, sealed }])

    const next = sealedItem(512)
    expect((await change(browser, { op: 'update', id, revision: 1, sealed: next })).status).toBe(200)
    expect(await browser.items()).toEqual([{ id, revision: 2, sealed: next }])

    expect((await change(browser, { op: 'delete', id, revision: 2 })).status).toBe(200)
    expect(await browser.items()).toEqual([])

    expect((await change(browser, { op: 'restore', id, revision: 3 })).status).toBe(200)
    expect(await browser.items()).toEqual([{ id, revision: 4, sealed: next }])
  })

  it('refuses out-of-date changes and saves nothing from that request', async () => {
    const { browser, id, sealed } = await userWithItem()
    const extra = { op: 'create', id: crypto.randomUUID(), sealed: sealedItem() }
    for (const stale of [
      { op: 'update', id, revision: 2, sealed: sealedItem() },
      { op: 'delete', id, revision: 2 },
      { op: 'restore', id, revision: 1 },
      { op: 'create', id, sealed: sealedItem() },
      { op: 'delete', id: crypto.randomUUID(), revision: 1 },
    ]) {
      const response = await change(browser, extra, stale)
      expect([response.status, await errorCode(response)]).toEqual([409, 'conflict'])
      expect(await browser.items()).toEqual([{ id, revision: 1, sealed }])
    }
  })

  it('come in pages', async () => {
    const { browser } = await newUser()
    const ids = Array.from({ length: 150 }, () => crypto.randomUUID()).sort()
    expect((await change(browser, ...ids.map((id) => ({ op: 'create', id, sealed: sealedItem() })))).status).toBe(200)
    const first = (await (await browser.get('/vault/items')).json()) as VaultPage
    const second = (await (await browser.get(`/vault/items?after=${first.next}`)).json()) as VaultPage
    expect([first.items.length, second.items.length, second.next]).toEqual([100, 50, null])
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual(ids)
    expect((await browser.get('/vault/items?after=x')).status).toBe(400)
  })

  it('are erased for good once undo is over', async () => {
    const { browser, id, userId } = await userWithItem()
    await change(browser, { op: 'delete', id, revision: 1 })
    const hourAgo = Date.now() - 61 * 60 * 1000
    await env.DB.prepare('update vault_items set deleted_at = ? where id = ?').bind(hourAgo, id).run()
    await change(browser, { op: 'create', id: crypto.randomUUID(), sealed: sealedItem() })
    const left = await env.DB.prepare('select id from vault_items where user_id = ?').bind(userId).all()
    expect(left.results.map((row) => row.id)).not.toContain(id)
    expect(left.results).toHaveLength(1)
  })

  it('stop at 5,000 for one user', async () => {
    const { browser, body } = await newUser()
    await env.DB.prepare(
      `with recursive n(i) as (select 1 union all select i + 1 from n where i < 5000)
       insert into vault_items (user_id, id, ciphertext, iv, crypto_version, revision, updated_at)
       select ?, 'filler-' || i, 'x', 'x', 1, 1, 0 from n`,
    )
      .bind(body.userId)
      .run()
    const response = await change(browser, { op: 'create', id: crypto.randomUUID(), sealed: sealedItem() })
    expect([response.status, await errorCode(response)]).toEqual([409, 'vault_full'])
  })
})

describe('one user and another user', () => {
  it("cannot read each other's items", async () => {
    const alice = await userWithItem()
    const bob = await userWithItem()
    expect((await alice.browser.items()).map((item) => item.id)).toEqual([alice.id])
    expect((await bob.browser.items()).map((item) => item.id)).toEqual([bob.id])
    // Asking for a page around the other user's item must not show it either.
    const page = (await (
      await bob.browser.get('/vault/items?after=00000000-0000-4000-8000-000000000000')
    ).json()) as VaultPage
    expect(page.items.map((item) => item.id)).toEqual([bob.id])
  })

  it.each(['update', 'delete'])("cannot %s each other's items", async (op) => {
    const alice = await userWithItem()
    const bob = await userWithItem()
    const attempt = { op, id: alice.id, revision: 1, ...(op === 'update' ? { sealed: sealedItem() } : {}) }
    const response = await change(bob.browser, attempt)
    expect([response.status, await errorCode(response)]).toEqual([409, 'conflict'])
    expect(await alice.browser.items()).toEqual([{ id: alice.id, revision: 1, sealed: alice.sealed }])
  })

  it("cannot restore each other's deleted items", async () => {
    const alice = await userWithItem()
    const bob = await userWithItem()
    await change(alice.browser, { op: 'delete', id: alice.id, revision: 1 })
    expect((await change(bob.browser, { op: 'restore', id: alice.id, revision: 2 })).status).toBe(409)
    expect(await alice.browser.items()).toEqual([])
    expect((await bob.browser.items()).map((item) => item.id)).toEqual([bob.id])
  })

  it('stay separate even when their items share an ID', async () => {
    const alice = await userWithItem()
    const bob = await newUser()
    const bobSealed = sealedItem()
    expect((await change(bob.browser, { op: 'create', id: alice.id, sealed: bobSealed })).status).toBe(200)

    // Bob owns an item with this ID now, so his changes succeed, but only on his own copy.
    const updated = sealedItem()
    expect((await change(bob.browser, { op: 'update', id: alice.id, revision: 1, sealed: updated })).status).toBe(200)
    expect(await bob.browser.items()).toEqual([{ id: alice.id, revision: 2, sealed: updated }])
    expect((await change(bob.browser, { op: 'delete', id: alice.id, revision: 2 })).status).toBe(200)
    expect((await change(bob.browser, { op: 'restore', id: alice.id, revision: 3 })).status).toBe(200)
    expect((await change(bob.browser, { op: 'delete', id: alice.id, revision: 4 })).status).toBe(200)
    // Even the final erasing of Bob's deleted items leaves Alice's alone.
    await env.DB.prepare('update vault_items set deleted_at = 1 where user_id = ?').bind(bob.body.userId).run()
    await change(bob.browser, { op: 'create', id: crypto.randomUUID(), sealed: sealedItem() })

    expect(await alice.browser.items()).toEqual([{ id: alice.id, revision: 1, sealed: alice.sealed }])
  })

  it('cannot name a different owner in the request', async () => {
    const alice = await userWithItem()
    const bob = await userWithItem()
    const attempt = { op: 'create', id: crypto.randomUUID(), sealed: sealedItem(), userId: alice.userId }
    expect((await change(bob.browser, attempt)).status).toBe(400)
    expect(await alice.browser.items()).toHaveLength(1)
  })
})

describe('size and format', () => {
  const id = crypto.randomUUID()
  it.each<[string, unknown[]]>([
    ['no changes', []],
    ['an unknown action', [{ op: 'erase', id }]],
    ['a missing item', [null]],
    ['a bad ID', [{ op: 'delete', id: 'x', revision: 1 }]],
    ['a bad revision', [{ op: 'delete', id, revision: 0 }]],
    ['a revision as text', [{ op: 'delete', id, revision: '1' }]],
    ['an extra part', [{ op: 'delete', id, revision: 1, name: 'Instagram' }]],
    ['readable data', [{ op: 'create', id, sealed: { name: 'Instagram' } }]],
    ['data that is not padded', [{ op: 'create', id, sealed: { ...sealedItem(), ciphertext: randomText(300) } }]],
    ['a short IV', [{ op: 'create', id, sealed: { ...sealedItem(), iv: randomText(8) } }]],
    ['an unknown version', [{ op: 'create', id, sealed: { ...sealedItem(), cryptoVersion: 2 } }]],
    ['an item over 64 KB', [{ op: 'create', id, sealed: sealedItem(256 * 192) }]],
    ['the same item twice', [{ op: 'delete', id, revision: 1 }, { op: 'delete', id, revision: 1 }]],
    ['too many saves', Array.from({ length: 201 }, () => ({ op: 'create', id: crypto.randomUUID(), sealed: sealedItem() }))],
  ])('refuses %s', async (_name, changes) => {
    const { browser } = await newUser()
    const response = await change(browser, ...changes)
    expect([response.status, await errorCode(response)]).toEqual([400, 'invalid_request'])
  })

  it('accepts the largest allowed item and refuses oversized requests', async () => {
    const { browser } = await newUser()
    const largest = { op: 'create', id, sealed: sealedItem(256 * 191) }
    expect((await change(browser, largest)).status).toBe(200)
    expect((await browser.send('POST', '/vault/changes', 'x'.repeat(2 * 1024 * 1024 + 1))).status).toBe(413)
  })
})
