import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import type { SignUpRequest } from '../../shared/api.ts'
import worker from '../../worker/index.ts'
import { newKdf, newUser, ORIGIN, randomText, signUpBody, uniqueIp, wholeDatabase, wrappedKey } from './client.ts'

/** Asks a server with this sign-up setting. */
async function ask(setting: unknown, path: string, body?: object, cookie = '') {
  const settings = { ...env, SIGN_UPS: setting } as Env
  const request = new Request(`${ORIGIN}/api${path}`, {
    method: body ? 'POST' : 'GET',
    body: body && JSON.stringify(body),
    headers: { origin: ORIGIN, 'content-type': 'application/json', 'cf-connecting-ip': uniqueIp(), cookie },
  })
  const response = await worker.fetch(request, settings)
  return { status: response.status, reply: await response.json(), cookie: response.headers.get('set-cookie') }
}
const refused = { status: 403, reply: { error: 'sign_ups_closed' }, cookie: null }

// Anything but the exact word must count as closed, above all a missing setting.
it.each(['closed', undefined, '', 'OPEN', 'open ', true])('refuses new accounts when the setting is %j', async (setting) => {
  const before = await wholeDatabase()
  expect(await ask(setting, '/auth/signup', signUpBody())).toEqual(refused)
  expect((await ask(setting, '/auth/signup')).reply).toEqual({ open: false })
  expect(await wholeDatabase()).toBe(before)
})

it('says the same about names that are taken, free or wrong', async () => {
  const { body } = await newUser()
  for (const wanted of [signUpBody(body.identifier), signUpBody(), { ...signUpBody(), identifier: '!' }, {}]) {
    expect(await ask('closed', '/auth/signup', wanted)).toEqual(refused)
  }
})

it('allows new accounts when open', async () => {
  expect((await ask('open', '/auth/signup')).reply).toEqual({ open: true })
  expect((await ask('open', '/auth/signup', signUpBody())).status).toBe(201)
})

it('lets existing users sign in, open their vault and recover while closed', async () => {
  const { body } = await newUser()
  const { identifier, recoveryLoginKey } = body
  const login = (loginKey: SignUpRequest['loginKey']) => ask('closed', '/auth/login', { identifier, loginKey })

  const signedIn = await login(body.loginKey)
  expect(signedIn.status).toBe(200)
  expect((await ask('closed', '/vault/items', undefined, signedIn.cookie!.split(';')[0])).status).toBe(200)

  expect((await ask('closed', '/auth/recovery/start', { identifier, recoveryLoginKey })).status).toBe(200)
  const loginKey = randomText(32)
  const finish = {
    identifier,
    recoveryLoginKey,
    kdf: newKdf(),
    loginKey,
    wrappedVaultKey: wrappedKey(),
    newRecovery: { recoveryLoginKey: randomText(32), recoveryWrappedVaultKey: wrappedKey() },
  }
  expect((await ask('closed', '/auth/recovery/finish', finish)).status).toBe(200)
  expect((await login(loginKey)).status).toBe(200)
})
