import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { clientIp } from '../../worker/rateLimit.ts'
import { Browser, errorCode, newUser, randomText, signUpBody, uniqueName, wholeDatabase } from './client.ts'

const wrongLogin = (browser: Browser, identifier: string) =>
  browser.post('/auth/login', { identifier, loginKey: randomText(32) })

describe('login limits', () => {
  it('stops after 5 wrong passwords, even if the next one is right', async () => {
    const { body } = await newUser()
    const browser = new Browser()
    for (let i = 0; i < 5; i++) expect((await wrongLogin(browser, body.identifier)).status).toBe(401)
    const blocked = await browser.post('/auth/login', { identifier: body.identifier, loginKey: body.loginKey })
    expect([blocked.status, await errorCode(blocked)]).toEqual([429, 'too_many_tries'])
    const wait = Number(blocked.headers.get('retry-after'))
    expect(wait).toBeGreaterThan(14 * 60)
    expect(wait).toBeLessThanOrEqual(15 * 60)
  })

  it('does not lock out the owner on another connection', async () => {
    const { body } = await newUser()
    const attacker = new Browser()
    for (let i = 0; i < 20; i++) await wrongLogin(attacker, body.identifier)
    const owner = await new Browser().post('/auth/login', { identifier: body.identifier, loginKey: body.loginKey })
    expect(owner.status).toBe(200)
  })

  it('cannot be beaten by sending many guesses at once', async () => {
    const { body } = await newUser()
    const browser = new Browser()
    const replies = await Promise.all(Array.from({ length: 20 }, () => wrongLogin(browser, body.identifier)))
    expect(replies.filter((reply) => reply.status === 401)).toHaveLength(5)
    expect(replies.filter((reply) => reply.status === 429)).toHaveLength(15)
  })

  it('starts again after a correct login', async () => {
    const { body } = await newUser()
    const browser = new Browser()
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 4; i++) expect((await wrongLogin(browser, body.identifier)).status).toBe(401)
      const right = await browser.post('/auth/login', { identifier: body.identifier, loginKey: body.loginKey })
      expect(right.status).toBe(200)
    }
  })

  it('starts again when the time is up', async () => {
    const { body } = await newUser()
    const browser = new Browser()
    for (let i = 0; i < 6; i++) await wrongLogin(browser, body.identifier)
    await env.DB.prepare('update rate_limits set expires_at = ?').bind(Date.now()).run()
    const right = await browser.post('/auth/login', { identifier: body.identifier, loginKey: body.loginKey })
    expect(right.status).toBe(200)
  })

  it('stops one address trying many names', async () => {
    const browser = new Browser()
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) statuses.push((await wrongLogin(browser, uniqueName())).status)
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true)
    expect(statuses[30]).toBe(429)
  })

  it('stops many addresses trying one name', async () => {
    const name = uniqueName()
    const replies = await Promise.all(Array.from({ length: 101 }, () => wrongLogin(new Browser(), name)))
    expect(replies.filter((reply) => reply.status === 429)).toHaveLength(1)
  })

  it('also covers the current password and the recovery key', async () => {
    const { browser, body } = await newUser()
    const wrongKey = () =>
      browser.post('/account/recovery-key', {
        currentLoginKey: randomText(32),
        recoveryLoginKey: body.recoveryLoginKey,
        recoveryWrappedVaultKey: body.recoveryWrappedVaultKey,
      })
    for (let i = 0; i < 5; i++) expect((await wrongKey()).status).toBe(403)
    expect((await wrongKey()).status).toBe(429)

    const recovery = () =>
      browser.post('/auth/recovery/start', { identifier: body.identifier, recoveryLoginKey: randomText(32) })
    for (let i = 0; i < 5; i++) expect((await recovery()).status).toBe(401)
    expect((await recovery()).status).toBe(429)
  })
})

describe('sign-up limits', () => {
  it('allows 5 new accounts an hour from one address', async () => {
    const browser = new Browser()
    for (let i = 0; i < 5; i++) expect((await browser.post('/auth/signup', signUpBody())).status).toBe(201)
    expect((await browser.post('/auth/signup', signUpBody())).status).toBe(429)
    expect((await new Browser().post('/auth/signup', signUpBody())).status).toBe(201)
  })
})

describe('rough limiter', () => {
  it('stops floods before they reach the database', async () => {
    const browser = new Browser()
    const replies = await Promise.all(
      Array.from({ length: 80 }, () => browser.post('/auth/params', { identifier: 'fake.flood' })),
    )
    expect(replies.filter((reply) => reply.status === 429).length).toBeGreaterThan(0)
  })
})

describe('addresses', () => {
  it('are never stored', async () => {
    const browser = new Browser('198.51.100.77')
    await wrongLogin(browser, uniqueName())
    expect(await wholeDatabase()).not.toContain('198.51.100.77')
  })

  it.each([
    ['203.0.113.5', '203.0.113.5'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::9', '2001:db8:1:2::/64'],
    ['2001:DB8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
  ])('counts %s as %s', (ip, expected) => {
    expect(clientIp(new Headers({ 'cf-connecting-ip': ip }))).toBe(expected)
  })
})
