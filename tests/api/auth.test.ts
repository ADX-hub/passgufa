import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import type { KdfSettings, LoginResponse } from '../../shared/api.ts'
import { Browser, errorCode, newUser, randomText, signUpBody, uniqueName, wholeDatabase } from './client.ts'

describe('sign-up', () => {
  it('signs the user in with a safe cookie', async () => {
    const browser = new Browser()
    const response = await browser.post('/auth/signup', signUpBody())
    expect(response.status).toBe(201)
    const cookie = response.headers.get('set-cookie')!
    expect(cookie).toMatch(/^__Host-session=[A-Za-z0-9_-]{43};/)
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(cookie).toContain(part)
    expect(cookie).not.toMatch(/Domain=/i)
    expect(await browser.signedIn()).toBe(true)
  })

  it('stores only hashes of the login keys and session', async () => {
    const { browser, body } = await newUser()
    const database = await wholeDatabase()
    expect(database).not.toContain(body.loginKey)
    expect(database).not.toContain(body.recoveryLoginKey)
    expect(database).not.toContain(browser.cookie.split('=')[1])
    expect(database).not.toContain(browser.ip)
    expect(database).toContain(body.wrappedVaultKey.ciphertext)
  })

  it('treats different spellings of a name or phone number as the same', async () => {
    const name = uniqueName()
    await newUser(name)
    await newUser('98765 43210')
    for (const spelling of [name.toUpperCase(), ` ${name} `, '+91 98765-43210', '9876543210', '(+91) 98765 43210']) {
      const response = await new Browser().post('/auth/signup', signUpBody(spelling))
      expect(response.status).toBe(409)
      expect(await errorCode(response)).toBe('identifier_taken')
    }
    const row = await env.DB.prepare("select identifier from users where identifier_type = 'phone'").first()
    expect(row).toEqual({ identifier: '+919876543210' })
  })

  it('gives a name to only one of two people signing up at once', async () => {
    const name = uniqueName()
    const replies = await Promise.all([1, 2, 3].map(() => new Browser().post('/auth/signup', signUpBody(name))))
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409, 409])
  })

  it("cannot take over another account by reusing its ID", async () => {
    const { body } = await newUser()
    const attacker = new Browser()
    const response = await attacker.post('/auth/signup', { ...signUpBody(), userId: body.userId })
    expect(response.status).toBe(409)
    expect(await attacker.signedIn()).toBe(false)
  })
})

describe('login', () => {
  it('returns the wrapped vault key for the right login key', async () => {
    const { body } = await newUser()
    const browser = new Browser()
    const response = await browser.post('/auth/login', { identifier: body.identifier, loginKey: body.loginKey })
    expect(response.status).toBe(200)
    expect((await response.json()) as LoginResponse).toEqual({
      userId: body.userId,
      wrappedVaultKey: body.wrappedVaultKey,
      recoveryConfirmed: false,
    })
    expect(await browser.signedIn()).toBe(true)
  })

  it('answers the same for a wrong password and an unknown name', async () => {
    const { body } = await newUser()
    const wrong = await new Browser().post('/auth/login', { identifier: body.identifier, loginKey: randomText(32) })
    const unknown = await new Browser().post('/auth/login', { identifier: uniqueName(), loginKey: randomText(32) })
    expect([wrong.status, await wrong.text()]).toEqual([unknown.status, await unknown.text()])
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('set-cookie')).toBeNull()
  })

  it('gives unknown names a steady made-up salt', async () => {
    const { body } = await newUser()
    const ask = async (identifier: string) =>
      (await (await new Browser().post('/auth/params', { identifier })).json()) as KdfSettings
    expect(await ask(body.identifier)).toEqual(body.kdf)
    const name = uniqueName()
    const first = await ask(name)
    expect(await ask(name)).toEqual(first)
    expect(first.salt).toHaveLength(body.kdf.salt.length)
    expect((await ask(uniqueName())).salt).not.toBe(first.salt)
  })

  it('compares hashes in constant time, also for unknown names', async () => {
    const { body } = await newUser()
    const compare = vi.spyOn(crypto.subtle, 'timingSafeEqual')
    try {
      await new Browser().post('/auth/login', { identifier: body.identifier, loginKey: randomText(32) })
      await new Browser().post('/auth/login', { identifier: uniqueName(), loginKey: randomText(32) })
      expect(compare).toHaveBeenCalledTimes(2)
      for (const [a, b] of compare.mock.calls) expect(a.byteLength).toBe(b.byteLength)
    } finally {
      compare.mockRestore()
    }
  })

  it('replaces the old session when logging in again', async () => {
    const { browser, body } = await newUser()
    const oldCookie = browser.cookie
    await browser.post('/auth/login', { identifier: body.identifier, loginKey: body.loginKey })
    expect(browser.cookie).not.toBe(oldCookie)
    const old = new Browser()
    old.cookie = oldCookie
    expect(await old.signedIn()).toBe(false)
  })
})

describe('sessions', () => {
  it('end on the server when locking', async () => {
    const { browser } = await newUser()
    const { cookie } = browser
    expect((await browser.post('/auth/logout', {})).status).toBe(200)
    expect(browser.cookie).toBe('')
    browser.cookie = cookie
    expect(await browser.signedIn()).toBe(false)
  })

  it('end after 12 hours', async () => {
    const { browser, body } = await newUser()
    const row = await env.DB.prepare('select expires_at - created_at as length from sessions where user_id = ?')
      .bind(body.userId)
      .first()
    expect(row).toEqual({ length: 12 * 60 * 60 * 1000 })
    await env.DB.prepare('update sessions set expires_at = ? where user_id = ?').bind(Date.now(), body.userId).run()
    expect(await browser.signedIn()).toBe(false)
  })

  it('refuse a tab that belongs to a different user', async () => {
    const alice = await newUser()
    const bob = await newUser()
    const ask = (id: string) => alice.browser.send('GET', '/vault/items', undefined, { 'x-user-id': id })
    expect((await ask(alice.body.userId)).status).toBe(200)
    expect((await ask(bob.body.userId)).status).toBe(401)
  })

  it('are needed for every private address', async () => {
    const visitor = new Browser()
    visitor.cookie = `__Host-session=${randomText(32)}`
    const replies = await Promise.all([
      visitor.get('/vault/items'),
      visitor.post('/vault/changes', { changes: [] }),
      visitor.post('/account/password', {}),
      visitor.post('/account/recovery-key', {}),
      visitor.post('/account/recovery-confirmed', {}),
    ])
    for (const reply of replies) expect([reply.status, await errorCode(reply)]).toEqual([401, 'signed_out'])
  })
})

describe('request checks', () => {
  it('refuses requests from other sites', async () => {
    const { browser, body } = await newUser()
    const login = JSON.stringify({ identifier: body.identifier, loginKey: body.loginKey })
    for (const origin of ['https://evil.example', 'http://app.example', 'null', '']) {
      expect((await browser.send('POST', '/auth/login', login, { origin })).status).toBe(403)
    }
    const asForm = { 'content-type': 'text/plain' }
    expect((await browser.send('POST', '/auth/login', login, asForm)).status).toBe(400)
  })

  it('never allows replies to be stored', async () => {
    const browser = new Browser()
    const replies = [await browser.get('/vault/items'), await browser.get('/nothing'), await browser.post('/auth/params', {})]
    for (const reply of replies) {
      expect(reply.headers.get('cache-control')).toBe('no-store')
      expect(reply.headers.get('content-security-policy')).toContain("default-src 'none'")
      expect(reply.headers.get('x-content-type-options')).toBe('nosniff')
    }
  })

  const good = signUpBody('fake.valid')
  it.each<[string, unknown]>([
    ['nothing', null],
    ['a list', []],
    ['an empty object', {}],
    ['a missing part', { ...good, loginKey: undefined }],
    ['an extra part', { ...good, password: 'Demo-Only-Pass-1' }],
    ['a short login key', { ...good, loginKey: randomText(31) }],
    ['a long login key', { ...good, loginKey: randomText(33) }],
    ['a login key that is not text', { ...good, loginKey: 5 }],
    ['a login key with odd characters', { ...good, loginKey: '+'.repeat(43) }],
    ['a login key in a second spelling', { ...good, loginKey: `${'A'.repeat(42)}B` }],
    ['a bad user ID', { ...good, userId: '1' }],
    ['weak Argon2id memory', { ...good, kdf: { ...good.kdf, memoryKib: 1024 } }],
    ['weak Argon2id iterations', { ...good, kdf: { ...good.kdf, iterations: 1 } }],
    ['a short salt', { ...good, kdf: { ...good.kdf, salt: randomText(8) } }],
    ['a wrong wrapped key size', { ...good, wrappedVaultKey: { ...good.wrappedVaultKey, ciphertext: randomText(47) } }],
    ['an unknown version', { ...good, wrappedVaultKey: { ...good.wrappedVaultKey, cryptoVersion: 2 } }],
    ['a short name', { ...good, identifier: 'ab' }],
    ['a name with spaces', { ...good, identifier: 'fake user' }],
    ['a name with a look-alike letter', { ...good, identifier: 'f\u0430ke.user' }],
    ['a phone number that is too short', { ...good, identifier: '12345' }],
    ['a phone number without its country code', { ...good, identifier: '2025550123' }],
    ['a huge name', { ...good, identifier: 'a'.repeat(1000) }],
  ])('refuses sign-up with %s', async (_name, body) => {
    const response = await new Browser().post('/auth/signup', body)
    expect([response.status, await errorCode(response)]).toEqual([400, 'invalid_request'])
  })

  it('refuses broken JSON and oversized requests', async () => {
    const browser = new Browser()
    expect((await browser.send('POST', '/auth/login', '{')).status).toBe(400)
    const huge = JSON.stringify({ identifier: 'x'.repeat(9000), loginKey: randomText(32) })
    expect((await browser.send('POST', '/auth/login', huge)).status).toBe(413)
    // Sent in pieces, so the size is not announced in advance.
    const stream = new Blob([huge]).stream()
    const streamed = await browser.send('POST', '/auth/login', stream)
    expect(streamed.status).toBe(413)
  })
})
