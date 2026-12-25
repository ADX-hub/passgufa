import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { App, openBrowser } from './app.ts'

// These use a fake clock, so that nobody has to wait 5 minutes.

const SECTION = 'Secret section'
let browser: Browser
let app: App

beforeAll(async () => {
  browser = await openBrowser()
  app = await App.open(browser, 'fake.secrets', true)
  await app.signUp()
  await app.addAccount(SECTION, { Email: 'a@example.com', 'Custom field': '4821' })
})
afterAll(() => browser?.close())

const onlySignIn = async () => {
  await app.heading('Welcome back').waitFor()
  expect(await app.page.locator('main').innerText()).not.toMatch(/Secret|Shop|Personal|example|My passwords/)
}

describe('locking', () => {
  it('shows nothing old after locking', async () => {
    await app.startAgain()
    await app.openAccount(SECTION)
    // Locks by itself, from deep inside the vault.
    await app.page.clock.fastForward(5 * 60_000 + 2000)
    await app.heading('Welcome back').waitFor()
    await app.page.clock.runFor(500)
    await onlySignIn()
    await app.page.goForward()
    await app.page.clock.runFor(500)
    await onlySignIn()
    await app.back()
    if (app.page.url() !== 'about:blank') await onlySignIn()
  })

  it.each([1, 2, 3])('shows only the sign-in screen after a reload (try %i)', async () => {
    await app.startAgain()
    await app.openAccount(SECTION)
    // Straight away, while the last step may still be being added.
    await app.page.reload()
    await app.page.clock.runFor(2000)
    await app.settle()
    expect(app.page.url()).toBe(inject('appUrl'))
    await onlySignIn()
    await app.back()
    if (app.page.url() !== 'about:blank') await onlySignIn()
  })
})

describe('custom fields', () => {
  const box = () => app.page.locator('.view-field', { hasText: 'Custom field' })

  it('are hidden until Show is tapped, also while editing', async () => {
    await app.startAgain()
    await app.openAccount(SECTION)
    expect(await box().innerText()).not.toContain('4821')
    await app.tap('Show Custom field')
    expect(await box().innerText()).toContain('4821')
    await app.tap('Hide Custom field')
    expect(await box().innerText()).not.toContain('4821')
    await app.tap('Edit')
    expect(await app.field('Custom field').getAttribute('type')).toBe('password')
    await app.tap('Show Custom field')
    expect(await app.field('Custom field').getAttribute('type')).toBe('text')
  })

  it('are cleared 30 seconds after copying', async () => {
    await app.startAgain()
    await app.openAccount(SECTION)
    await app.tap('Copy Custom field')
    await app.text(/^Custom field copied. We'll try to clear it in 30 seconds/).waitFor()
    await app.page.clock.runFor(29_000)
    expect((await app.notes()).copied).toEqual(['4821'])
    await app.page.clock.runFor(2000)
    expect((await app.notes()).copied).toEqual(['4821', ' '])
  })
})
