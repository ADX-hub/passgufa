import { createHash } from 'node:crypto'
import { createServer, request, type Server } from 'node:http'
import type { Browser } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, expect, inject, it } from 'vitest'
import { App, openBrowser } from './app.ts'

/** Stands between the browser and the app, so a test can publish a new version or cut the line. */
class Site {
  release = 1
  /** Pretends a file of the new version did not arrive as it was built. */
  broken = false
  /** Pretends the browser never switches to the new version. */
  stuck = false
  private server: Server
  url = ''

  constructor() {
    this.server = createServer((incoming, outgoing) => {
      const target = new URL(incoming.url!, inject('appUrl'))
      const headers = { ...incoming.headers }
      delete headers['accept-encoding']
      const forward = request(target, { method: incoming.method, headers }, (reply) => {
        const chunks: Buffer[] = []
        reply.on('data', (chunk) => chunks.push(chunk))
        reply.on('end', () => {
          const body = this.rewrite(target.pathname, Buffer.concat(chunks))
          const { 'content-length': _, 'transfer-encoding': __, etag: ___, ...rest } = reply.headers
          outgoing.writeHead(reply.statusCode!, rest).end(body)
        })
      })
      forward.on('error', () => outgoing.destroy())
      incoming.pipe(forward)
    })
  }

  private page = (html: string) => html.replace('<title>Password manager', `<title>Password manager ${this.release}`)
  private rewrite(path: string, body: Buffer): Buffer | string {
    if (this.release === 1 || !['/', '/sw.js'].includes(path)) return body
    if (path === '/') return this.page(body.toString())
    const hash = createHash('sha256').update(this.broken ? 'something else' : this.page(this.html)).digest('hex')
    const code = this.stuck ? body.toString().replace('self.skipWaiting()', 'void 0') : body.toString()
    return code.replace(/(VERSION = ')/, `$1${this.release}`).replace(/("\/": ")[0-9a-f]+/, `$1${hash}`)
  }
  private html = ''

  async open(port = 0) {
    this.html = await (await fetch(inject('appUrl'))).text()
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve))
    this.url = `http://127.0.0.1:${(this.server.address() as { port: number }).port}/`
  }
  close() {
    this.server.closeAllConnections()
    return new Promise((resolve) => this.server.close(resolve))
  }
}

let browser: Browser
let app: App
let site: Site
let user = 0

beforeAll(async () => void (browser = await openBrowser()))
afterAll(() => browser?.close())
beforeEach(async () => {
  site = new Site()
  await site.open()
  app = await App.open(browser, `fake.pwa${'x'.repeat(user++)}`, false, { url: site.url, serviceWorker: true })
  await app.page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))
  await app.page.reload()
  await app.heading('Welcome back').waitFor()
  expect(await app.page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
})
afterEach(async () => {
  await app?.page.context().close()
  await site.close().catch(() => {})
})

const stored = () =>
  app.page.evaluate(async () => {
    const found: { cache: string; path: string; text: string }[] = []
    for (const cache of await caches.keys()) {
      const open = await caches.open(cache)
      for (const request of await open.keys()) {
        found.push({ cache, path: new URL(request.url).pathname, text: await (await open.match(request))!.text() })
      }
    }
    return found
  })
const publish = async (release: number) => {
  site.release = release
  await app.page.evaluate(() => navigator.serviceWorker.getRegistration().then((found) => found!.update()).catch(() => {}))
}
const mark = (page = app.page) => page.evaluate(() => void Object.assign(window, { sameLoad: true }))
const isSameLoad = (page = app.page) => page.evaluate(() => 'sameLoad' in window)

it('stores only its own files, never API replies or vault data', async () => {
  const before = (await stored()).map(({ path }) => path).sort()
  const replies: string[] = []
  app.page.on('response', async (reply) => {
    if (reply.url().includes('/api/')) replies.push(await reply.text().catch(() => ''))
  })
  await app.signUp()
  await app.addAccount('Fake section', { Password: 'Demo-Only-Pass-1' })
  await app.page.reload()
  await app.signIn()
  // Even asking for an address under /api/ directly must not store it.
  await app.page.evaluate(() => fetch('/api/vault/items').then((reply) => reply.text()))
  const after = await stored()

  const listed = Object.keys(JSON.parse((await (await fetch(`${site.url}sw.js`)).text()).match(/FILES = (\{[^}]*\})/)![1]))
  expect(before).toEqual(listed.sort())
  expect(after.map(({ path }) => path).sort()).toEqual(before)
  expect(before.filter((path) => path.startsWith('/api') || path.startsWith('/_') || path === '/sw.js')).toEqual([])
  const sealed = replies.flatMap((reply) => reply.match(/[\w-]{40,}/g) ?? [])
  expect(sealed.length).toBeGreaterThan(3)
  const everything = after.map(({ text }) => text).join('\n')
  for (const secret of [...sealed, 'Fake section', 'Demo-Only-Pass-1', 'fake.pwa']) expect(everything.includes(secret)).toBe(false)
  expect(await app.page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual([0, 0, 0])
})

it('opens without internet and says so, instead of a blank page', async () => {
  await site.close()
  await app.page.context().setOffline(true)
  await app.page.reload()
  await app.heading('Welcome back').waitFor()
  await app.text(/You're offline. You can't sign in or save/).waitFor()
  await app.field('Username or phone number').fill('fake.pwa')
  await app.field('Password').fill('fake violet stone kite')
  await app.tap('Unlock')
  await app.text(/Can't connect. Check your internet/).waitFor()
  await app.page.context().setOffline(false)
  await app.text(/You're offline/).waitFor({ state: 'detached' })
})

it('says what is wrong if the very first visit loses its connection', async () => {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const page = await context.newPage()
  await page.route('**/assets/**', (route) => route.abort())
  await page.goto(site.url)
  await page.getByText(/check your internet connection, then reload/).waitFor()
  await context.close()
})

it('offers an update, and never reloads by itself or over unsaved changes', async () => {
  await app.signUp()
  await app.addAccount('Fake section', { Email: 'a@example.com' })
  await app.tap('Edit')
  await app.field('Email').fill('typed@example.com')
  const second = await app.page.context().newPage()
  await second.goto(site.url)
  await Promise.all([mark(), mark(second)])

  await publish(2)
  await app.text('Update available').waitFor()
  await second.getByText('Update available').waitFor()
  await app.tap('Update')
  await app.text(/Save your changes first/).waitFor()
  await app.settle()
  expect([await isSameLoad(), await app.field('Email').inputValue()]).toEqual([true, 'typed@example.com'])

  await app.tap('Done')
  await app.button('Edit').waitFor()
  await app.tap('Update')
  await app.heading('Welcome back').waitFor()
  await app.page.waitForFunction(() => document.title === 'Password manager 2')
  expect(await isSameLoad()).toBe(false)
  // The other tab stays as it is until it is told to update as well.
  expect([await isSameLoad(second), await second.title()]).toEqual([true, 'Password manager'])
  await second.getByRole('button', { name: 'Update', exact: true }).click()
  await second.waitForFunction(() => document.title === 'Password manager 2')
  await app.signIn()
  await app.openAccount('Fake section')
  expect(await app.value('Email')).toBe('typed@example.com')
})

it('does not leave the user waiting if the browser never switches', async () => {
  site.stuck = true
  await publish(2)
  await app.text('Update available').waitFor()
  await mark()
  await app.tap('Update')
  await app.page.waitForFunction(() => !('sameLoad' in window))
  await app.heading('Welcome back').waitFor()
  await app.text('Update available').waitFor()
})

it('keeps the old version if a new one arrives damaged', async () => {
  site.broken = true
  await publish(2)
  await app.page.waitForTimeout(1000)
  expect(await app.text('Update available').isVisible()).toBe(false)
  await app.page.reload()
  await app.heading('Welcome back').waitFor()
  expect(await app.page.title()).toBe('Password manager')
  expect(new Set((await stored()).map(({ cache }) => cache)).size).toBe(1)
})

it('can be installed', async () => {
  const session = await app.page.context().newCDPSession(app.page)
  const { errors, url } = await session.send('Page.getAppManifest')
  expect([errors, new URL(url).pathname]).toEqual([[], '/manifest.webmanifest'])
  const { installabilityErrors } = await session.send('Page.getInstallabilityErrors')
  // Test windows are always private ones, which cannot install anything.
  expect(installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== 'in-incognito')).toEqual([])
})
