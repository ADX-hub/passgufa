import { describe, expect, it, vi } from 'vitest'
import type { LoginResponse, RecoveryStartResponse, SignUpRequest } from '../../shared/api.ts'
import { Browser, errorCode, newKdf, newUser, randomText, userRow, whileFailing, wrappedKey } from './client.ts'

const newPassword = () => ({ kdf: newKdf(), loginKey: randomText(32), wrappedVaultKey: wrappedKey() })
const newRecovery = () => ({ recoveryLoginKey: randomText(32), recoveryWrappedVaultKey: wrappedKey() })

const login = (body: SignUpRequest, loginKey = body.loginKey, browser = new Browser()) =>
  browser.post('/auth/login', { identifier: body.identifier, loginKey })

async function secondBrowser(body: SignUpRequest): Promise<Browser> {
  const browser = new Browser()
  expect((await login(body, body.loginKey, browser)).status).toBe(200)
  return browser
}

describe('change password', () => {
  it('switches to the new password and ends all other sessions', async () => {
    const { browser, body } = await newUser()
    const other = await secondBrowser(body)
    const stranger = await newUser()
    const next = newPassword()

    const response = await browser.post('/account/password', { currentLoginKey: body.loginKey, ...next })
    expect(response.status).toBe(200)

    expect(await browser.signedIn()).toBe(true)
    expect(await other.signedIn()).toBe(false)
    expect(await stranger.browser.signedIn()).toBe(true)
    expect((await login(body)).status).toBe(401)
    const renewed = await login(body, next.loginKey)
    expect(((await renewed.json()) as LoginResponse).wrappedVaultKey).toEqual(next.wrappedVaultKey)
    // The recovery key must keep working.
    const recovery = { identifier: body.identifier, recoveryLoginKey: body.recoveryLoginKey }
    expect((await new Browser().post('/auth/recovery/start', recovery)).status).toBe(200)
  })

  it('needs the current password', async () => {
    const { browser, body } = await newUser()
    const before = await userRow(body.userId)
    const response = await browser.post('/account/password', { currentLoginKey: randomText(32), ...newPassword() })
    expect([response.status, await errorCode(response)]).toEqual([403, 'wrong_details'])
    expect(await userRow(body.userId)).toEqual(before)
  })

  it.each(['delete on sessions', 'update on users'])('changes nothing if the "%s" step fails', async (step) => {
    const { browser, body } = await newUser()
    const other = await secondBrowser(body)
    const before = await userRow(body.userId)
    const next = newPassword()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    await whileFailing(step, async () => {
      const response = await browser.post('/account/password', { currentLoginKey: body.loginKey, ...next })
      expect([response.status, await errorCode(response)]).toEqual([500, 'server_error'])
    })
    const logged = JSON.stringify(log.mock.calls)
    log.mockRestore()

    expect(await userRow(body.userId)).toEqual(before)
    expect(await other.signedIn()).toBe(true)
    expect((await login(body)).status).toBe(200)
    expect((await login(body, next.loginKey)).status).toBe(401)
    // The log names the failed address and nothing that was sent.
    expect(logged).toContain('/api/account/password')
    for (const sent of [next.loginKey, next.kdf.salt, next.wrappedVaultKey.ciphertext, body.loginKey, body.userId]) {
      expect(logged).not.toContain(sent)
    }
  })

  it('lets only one of two changes at once win', async () => {
    const { browser, body } = await newUser()
    const options = [newPassword(), newPassword()]
    const replies = await Promise.all(
      options.map((next) => browser.post('/account/password', { currentLoginKey: body.loginKey, ...next })),
    )
    expect(replies.filter((reply) => reply.status === 200)).toHaveLength(1)
    const winner = options[replies.findIndex((reply) => reply.status === 200)]
    const response = await login(body, winner.loginKey)
    expect(((await response.json()) as LoginResponse).wrappedVaultKey).toEqual(winner.wrappedVaultKey)
  })
})

describe('new recovery key', () => {
  it('replaces the old key and asks for confirmation again', async () => {
    const { browser, body } = await newUser()
    expect((await browser.post('/account/recovery-confirmed', {})).status).toBe(200)
    expect(((await (await login(body)).json()) as LoginResponse).recoveryConfirmed).toBe(true)

    const next = newRecovery()
    expect((await browser.post('/account/recovery-key', { currentLoginKey: body.loginKey, ...next })).status).toBe(200)
    expect(((await (await login(body)).json()) as LoginResponse).recoveryConfirmed).toBe(false)

    const start = (recoveryLoginKey: string) =>
      new Browser().post('/auth/recovery/start', { identifier: body.identifier, recoveryLoginKey })
    expect((await start(body.recoveryLoginKey)).status).toBe(401)
    expect((await start(next.recoveryLoginKey)).status).toBe(200)
  })

  it('needs the current password', async () => {
    const { browser, body } = await newUser()
    const before = await userRow(body.userId)
    const wrong = await browser.post('/account/recovery-key', { currentLoginKey: randomText(32), ...newRecovery() })
    expect(wrong.status).toBe(403)
    expect(await userRow(body.userId)).toEqual(before)
  })
})

describe('recovery', () => {
  const finishBody = (body: SignUpRequest, recoveryLoginKey = body.recoveryLoginKey) => ({
    identifier: body.identifier,
    recoveryLoginKey,
    ...newPassword(),
    newRecovery: newRecovery(),
  })

  it('sets a new password and recovery key, and ends every old session', async () => {
    const { browser: oldBrowser, body } = await newUser()
    const browser = new Browser()
    const start = await browser.post('/auth/recovery/start', {
      identifier: body.identifier,
      recoveryLoginKey: body.recoveryLoginKey,
    })
    expect((await start.json()) as RecoveryStartResponse).toEqual({
      userId: body.userId,
      recoveryWrappedVaultKey: body.recoveryWrappedVaultKey,
    })
    expect(await browser.signedIn()).toBe(false)

    const finish = finishBody(body)
    expect((await browser.post('/auth/recovery/finish', finish)).status).toBe(200)
    expect(await browser.signedIn()).toBe(true)
    expect(await oldBrowser.signedIn()).toBe(false)
    expect((await login(body)).status).toBe(401)
    expect((await login(body, finish.loginKey)).status).toBe(200)
    // The used recovery key no longer works.
    expect((await new Browser().post('/auth/recovery/finish', finishBody(body))).status).toBe(401)
  })

  it('refuses a wrong recovery key at both steps', async () => {
    const { body } = await newUser()
    const before = await userRow(body.userId)
    const wrong = randomText(32)
    const start = await new Browser().post('/auth/recovery/start', {
      identifier: body.identifier,
      recoveryLoginKey: wrong,
    })
    const finish = await new Browser().post('/auth/recovery/finish', finishBody(body, wrong))
    expect([start.status, finish.status]).toEqual([401, 401])
    // The login key must not work in place of the recovery login key.
    const swapped = await new Browser().post('/auth/recovery/finish', finishBody(body, body.loginKey))
    expect(swapped.status).toBe(401)
    expect(await userRow(body.userId)).toEqual(before)
  })

  it.each(['update on users', 'delete on sessions', 'insert on sessions'])(
    'changes nothing if the "%s" step fails',
    async (step) => {
      const { browser: oldBrowser, body } = await newUser()
      const before = await userRow(body.userId)
      const browser = new Browser()
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      await whileFailing(step, async () => {
        const response = await browser.post('/auth/recovery/finish', finishBody(body))
        expect(response.status).toBe(500)
        expect(response.headers.get('set-cookie')).toBeNull()
      })
      log.mockRestore()

      expect(await userRow(body.userId)).toEqual(before)
      expect(await oldBrowser.signedIn()).toBe(true)
      expect((await login(body)).status).toBe(200)
      // Trying again works, so nobody is locked out.
      expect((await browser.post('/auth/recovery/finish', finishBody(body))).status).toBe(200)
    },
  )

  it('lets the new password in even after many wrong ones', async () => {
    const { body } = await newUser()
    const browser = new Browser()
    for (let i = 0; i < 6; i++) await login(body, randomText(32), browser)
    const finish = finishBody(body)
    expect((await browser.post('/auth/recovery/finish', finish)).status).toBe(200)
    expect((await login(body, finish.loginKey, browser)).status).toBe(200)
  })
})
