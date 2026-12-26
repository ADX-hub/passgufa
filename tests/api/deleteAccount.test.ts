import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import type { SignUpRequest } from '../../shared/api.ts'
import { Browser, errorCode, newKdf, newUser, randomText, sealedItem, userRow, whileFailing, wrappedKey } from './client.ts'

const count = async (table: 'sessions' | 'vault_items', userId: string) =>
  (await env.DB.prepare(`select count(*) as n from ${table} where user_id = ?`).bind(userId).first<{ n: number }>())!.n

async function fullUser() {
  const user = await newUser()
  const ids = [crypto.randomUUID(), crypto.randomUUID()]
  await user.browser.post('/vault/changes', { changes: ids.map((id) => ({ op: 'create', id, sealed: sealedItem() })) })
  // One of them is deleted, but still kept for undo.
  await user.browser.post('/vault/changes', { changes: [{ op: 'delete', id: ids[0], revision: 1 }] })
  const other = new Browser()
  await other.post('/auth/login', { identifier: user.body.identifier, loginKey: user.body.loginKey })
  return { ...user, other }
}
const left = async ({ userId }: SignUpRequest) => [
  (await userRow(userId)) === null ? 0 : 1, await count('sessions', userId), await count('vault_items', userId),
]

describe('delete account', () => {
  it('removes the user, every session and every item, and nobody else\'s', async () => {
    const { browser, body, other } = await fullUser()
    const stranger = await fullUser()
    expect(await left(body)).toEqual([1, 2, 2])

    const response = await browser.post('/account/delete', { currentLoginKey: body.loginKey })
    expect(response.status).toBe(200)
    expect(browser.cookie).toBe('')
    expect(await left(body)).toEqual([0, 0, 0])
    expect(await other.signedIn()).toBe(false)
    const login = await new Browser().post('/auth/login', { identifier: body.identifier, loginKey: body.loginKey })
    expect(login.status).toBe(401)
    const recovery = { identifier: body.identifier, recoveryLoginKey: body.recoveryLoginKey }
    expect((await new Browser().post('/auth/recovery/start', recovery)).status).toBe(401)
    expect(await left(stranger.body)).toEqual([1, 2, 2])
    // The name can be used again, and starts empty.
    const again = await newUser(body.identifier)
    expect(await again.browser.items()).toEqual([])
  })

  it('needs the current password, and limits guesses', async () => {
    const { browser, body } = await fullUser()
    for (let i = 0; i < 5; i++) {
      const wrong = await browser.post('/account/delete', { currentLoginKey: randomText(32) })
      expect([wrong.status, await errorCode(wrong)]).toEqual([403, 'wrong_details'])
    }
    expect((await browser.post('/account/delete', { currentLoginKey: body.loginKey })).status).toBe(429)
    expect(await left(body)).toEqual([1, 2, 2])
  })

  it('refuses a missing password, a stranger and another site', async () => {
    const { browser, body } = await fullUser()
    const good = { currentLoginKey: body.loginKey }
    expect((await browser.post('/account/delete', {})).status).toBe(400)
    expect((await new Browser().post('/account/delete', good)).status).toBe(401)
    const stranger = await newUser()
    expect((await stranger.browser.post('/account/delete', good)).status).toBe(403)
    const elsewhere = await browser.send('POST', '/account/delete', JSON.stringify(good), { origin: 'https://evil.example' })
    expect(elsewhere.status).toBe(403)
    expect(await left(body)).toEqual([1, 2, 2])
  })

  it.each(['delete on vault_items', 'delete on sessions', 'delete on users'])('removes nothing if the "%s" step fails', async (step) => {
    const { browser, body } = await fullUser()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await whileFailing(step, async () => {
      expect((await browser.post('/account/delete', { currentLoginKey: body.loginKey })).status).toBe(500)
    })
    log.mockRestore()
    expect(await left(body)).toEqual([1, 2, 2])
    expect(await browser.items()).toHaveLength(1)
  })

  it('never leaves part of an account when the password changes at the same moment', async () => {
    const { browser, body } = await fullUser()
    const next = { kdf: newKdf(), loginKey: randomText(32), wrappedVaultKey: wrappedKey() }
    const [removed, changed] = await Promise.all([
      browser.post('/account/delete', { currentLoginKey: body.loginKey }),
      browser.post('/account/password', { currentLoginKey: body.loginKey, ...next }),
    ])
    const [user, , items] = await left(body)
    expect([user, items]).toEqual(removed.status === 200 ? [0, 0] : [1, 2])
    expect([removed.status, changed.status].filter((status) => status === 200)).toHaveLength(1)
  })

  it('leaves no way to save items for a user who is gone', async () => {
    const { browser, body } = await fullUser()
    await browser.post('/account/delete', { currentLoginKey: body.loginKey })
    const { ciphertext, iv } = sealedItem()
    const late = env.DB.prepare('insert into vault_items values (?, ?, ?, ?, 1, 1, 0, null)').bind(body.userId, crypto.randomUUID(), ciphertext, iv)
    await expect(late.run()).rejects.toThrow(/FOREIGN KEY/)
  })
})
