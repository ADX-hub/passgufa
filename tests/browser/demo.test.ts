import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, expect, inject, it } from 'vitest'
import { App, openBrowser } from './app.ts'

let browser: Browser
let app: App
/** Everything the page asked for since the demo was opened. */
let requests: { address: string; sent: string | null }[]

beforeAll(async () => void (browser = await openBrowser()))
afterAll(() => browser?.close())
beforeEach(async () => {
  app = await App.open(browser, 'fake.demo')
  requests = []
  app.page.on('request', (request) => requests.push({ address: request.url(), sent: request.postData() }))
})

const cards = () => app.page.locator('.section-card')
const label = () => app.page.locator('.banner', { hasText: 'Demo' })
async function start() {
  await app.tap('Try the demo')
  await app.button('New section').waitFor()
  expect(await cards().count()).toBe(3)
}
const onlySignIn = async () => {
  await app.heading('Welcome back').waitFor()
  expect(await label().count()).toBe(0)
  expect(await app.page.locator('main').innerText()).not.toMatch(/Social media|My passwords|Not-A-Real/)
}
/** Nothing went to the server, whatever was done, and nothing was kept. */
async function checkNothingLeft() {
  expect(requests.filter(({ address, sent }) => address.includes('/api/') || sent !== null)).toEqual([])
  const kept = await app.page.evaluate(async () => ({
    local: localStorage.length, session: sessionStorage.length, cookie: document.cookie,
    databases: (await indexedDB.databases()).length, caches: (await caches.keys()).length, address: location.href,
  }))
  expect(kept).toEqual({ local: 0, session: 0, cookie: '', databases: 0, caches: 0, address: inject('appUrl') })
  expect(await app.page.context().cookies()).toEqual([])
  for (const step of (await app.notes()).steps) expect(step).toMatch(/^\[\{"depth":\d+\},""\]$/)
}

it('lets someone try everything without sending or saving any of it', async () => {
  await start()
  await label().waitFor()
  await app.page.getByLabel('Search passwords').fill('bakery')
  await app.page.locator('.result').click()
  expect(await app.value('Password')).toBe('Not-A-Real-Pass-2')
  await app.tap('Copy Password')
  expect((await app.notes()).copied).toEqual(['Not-A-Real-Pass-2'])
  await app.tap('Edit')
  await app.field('Account name').fill('Typed in the demo')
  await app.tap('Done')
  await app.heading('Typed in the demo').waitFor()
  await label().waitFor()
  // Up through its app and section.
  await app.page.locator('.back', { hasText: 'Instagram' }).click()
  await app.page.locator('.back', { hasText: 'Social media' }).click()
  await app.page.locator('.back', { hasText: 'All sections' }).click()
  await app.page.getByLabel('Search passwords').fill('')
  await app.addSection('Made in the demo')
  await app.page.getByLabel('Section picture').setInputFiles('public/icon-192.png')
  await app.button('Remove picture').waitFor()
  await app.addApp('Shop')
  await app.page.locator('.back').click()
  await app.page.locator('.back').click()
  expect(await cards().count()).toBe(4)
  await checkNothingLeft()
  await app.tap('Leave demo')
  await onlySignIn()
  await app.settle()
  await checkNothingLeft()

  await start()
  expect(await app.text(/Typed in the demo|Made in the demo/).count()).toBe(0)
})

it('has nothing about an account, and says what it is on every screen', async () => {
  await start()
  for (const name of ['Settings', 'Lock']) expect(await app.button(name).count()).toBe(0)
  await cards().first().click()
  await label().waitFor()
  await app.page.locator('.app-grid button').first().click()
  await label().waitFor()
  await app.page.locator('.row').first().click()
  await app.button('Edit').waitFor()
  // Stays in view while scrolling.
  await app.page.setViewportSize({ width: 390, height: 300 })
  await app.page.mouse.wheel(0, 500)
  await app.settle()
  const box = (await app.button('Leave demo').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThan(300)
})

it('starts again after a reload, without asking, even with something unsaved', async () => {
  await start()
  await cards().first().click()
  await app.page.locator('.app-grid button').first().click()
  await app.page.locator('.row').first().click()
  await app.tap('Edit')
  await app.field('Account name').fill('Not saved')
  let asked = false
  app.page.on('dialog', (dialog) => ((asked = true), void dialog.accept()))
  await app.page.reload()
  await onlySignIn()
  expect(asked).toBe(false)
  await start()
  await checkNothingLeft()
})

it('leaves in one tap from a form, and shows nothing old when going back or forward', async () => {
  await start()
  await cards().first().click()
  await app.tap('Leave demo')
  await onlySignIn()
  await app.settle()
  await app.page.goForward().catch(() => {})
  await onlySignIn()
  await start()
  await cards().first().click()
  await app.button('Add app').waitFor()
  await app.back()
  await app.heading('My passwords').waitFor()
  await app.back()
  await onlySignIn()
  expect(app.page.url()).toBe(inject('appUrl'))
})

it('fits small and wide screens', async () => {
  await start()
  for (const [width, menu] of [[320, false], [390, false], [900, true], [1440, true]] as const) {
    await app.page.setViewportSize({ width, height: 800 })
    await app.page.locator('.side-menu').waitFor({ state: menu ? 'visible' : 'detached' })
    for (const name of ['Settings', 'Lock']) expect(await app.button(name).count()).toBe(0)
    const { wide, banner, side, end } = await app.page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
      return { wide: document.documentElement.scrollWidth > innerWidth, banner: box('.banner')!.left, side: box('.side-menu')?.right ?? 0, end: innerWidth - box('.banner button')!.right }
    })
    expect(wide).toBe(false)
    expect(banner).toBeGreaterThanOrEqual(side)
    expect(end).toBeGreaterThanOrEqual(0)
  }
})

it('works without a connection, and from the closed sign-up screen', async () => {
  await app.page.route('**/api/auth/signup', (route) => route.fulfill({ json: { open: false } }))
  await app.tap('Create an account')
  await app.heading('Sign-ups are closed').waitFor()
  await app.page.context().setOffline(true)
  await start()
  expect(await app.text(/You're offline/).count()).toBe(0)
  await app.tap('Leave demo')
  await onlySignIn()
  await app.text(/You're offline/).waitFor()
})

it('is separate from a real account used before and after it', async () => {
  await app.signUp()
  await app.addSection('Real section')
  await app.page.locator('.back').click()
  await app.tap('Lock')
  await app.settle()
  requests.length = 0
  await start()
  expect(await app.text('Real section').count()).toBe(0)
  await app.addSection('Made in the demo')
  await app.tap('Leave demo')
  await onlySignIn()
  expect(requests.filter(({ address }) => address.includes('/api/'))).toEqual([])
  await app.signIn()
  expect(await cards().allInnerTexts()).toHaveLength(1)
  await app.text('Real section').waitFor()
  expect(await label().count()).toBe(0)
})
