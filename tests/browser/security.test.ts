import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, inject, it } from 'vitest'
import { App, openBrowser } from './app.ts'

let browser: Browser
let app: App
const outside: string[] = []
const complaints: string[] = []

beforeAll(async () => {
  browser = await openBrowser()
  app = await App.open(browser, 'fake.security', false, { serviceWorker: true })
  app.page.on('request', (request) => {
    if (!/^(blob:)?http:\/\/127\.0\.0\.1:/.test(request.url())) outside.push(request.url())
  })
  app.page.on('console', (message) => message.type() === 'error' && complaints.push(message.text()))
  app.page.on('pageerror', (error) => complaints.push(String(error)))
})
afterAll(() => browser?.close())

it('sends strict headers with the page, its files and the API', async () => {
  const page = (await fetch(inject('appUrl'))).headers
  const policy = page.get('content-security-policy')!.split('; ')
  expect(policy).toContain("default-src 'none'")
  expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'")
  expect(policy).toContain("connect-src 'self'")
  expect(policy).toContain("frame-ancestors 'none'")
  expect(policy.join()).not.toMatch(/unsafe-inline|'unsafe-eval'|https?:|\*|data:/)
  expect([page.get('referrer-policy'), page.get('x-content-type-options'), page.get('x-frame-options')]).toEqual(['no-referrer', 'nosniff', 'DENY'])

  const reply = await fetch(`${inject('appUrl')}api/vault/items`)
  expect([reply.status, reply.headers.get('cache-control')]).toEqual([401, 'no-store'])
  expect((await fetch(`${inject('appUrl')}sw.js`)).headers.get('content-type')).toContain('javascript')
})

it('works under that policy without breaking it or contacting any other site', async () => {
  await app.signUp()
  await app.addAccount('Fake section', { Password: 'Demo-Only-Pass-1', Website: 'https://example.com' })
  await app.goHome()
  await app.page.locator('.section-card').click()
  await app.page.getByLabel('Section picture').setInputFiles('public/icon-192.png')
  await app.button('Remove picture').waitFor()
  expect(complaints).toEqual([])
  expect(outside).toEqual([])
})

it('keeps the sign-in cookie away from the page', async () => {
  const [cookie] = await app.page.context().cookies()
  expect(cookie).toMatchObject({ name: '__Host-session', httpOnly: true, secure: true, sameSite: 'Strict', path: '/' })
  expect(await app.page.evaluate(() => document.cookie)).toBe('')
})

it('blocks code and requests that do not belong to the app', async () => {
  const result = await app.page.evaluate(async () => {
    const inline = document.createElement('script')
    inline.textContent = 'window.broken = true'
    document.body.append(inline)
    const image = document.createElement('div')
    image.innerHTML = '<img src="x" onerror="window.broken = true">'
    document.body.append(image)
    // From a timer, as the browser lets the test's own direct calls use eval.
    const attempt = (action: () => unknown) =>
      new Promise((resolve) => setTimeout(resolve, 0)).then(action).then(() => 'allowed', () => 'blocked')
    const elsewhere: string = 'https://example.com/x.js'
    const results = [
      await attempt(() => new Function('return 1')()),
      await attempt(() => fetch('https://example.com/')),
      await attempt(() => import(/* @vite-ignore */ elsewhere)),
    ]
    await new Promise((resolve) => setTimeout(resolve, 300))
    return [...results, 'broken' in window]
  })
  expect(result).toEqual(['blocked', 'blocked', 'blocked', false])
})
