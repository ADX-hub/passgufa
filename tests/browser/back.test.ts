import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest'
import { App, openBrowser, PASSWORD } from './app.ts'

const SECTION = 'Secret section'
let browser: Browser
let app: App

beforeAll(async () => {
  browser = await openBrowser()
  app = await App.open(browser, 'fake.back')
  await app.signUp()
  await app.addAccount(SECTION, { Email: 'a@example.com', 'Custom field': '4821' })
  await app.tap('‹ Shop')
  await app.tap(`‹ ${SECTION}`)
  await app.addApp('Second')
})
afterAll(() => browser?.close())
beforeEach(() => app.startAgain())

const back = async () => {
  await app.settle()
  await app.back()
}
const isHome = () => app.heading('My passwords').waitFor()
const sheet = (title: string) => app.page.getByRole('dialog', { name: title })

describe('the Back button', () => {
  it('goes back one screen at a time, and only leaves from the first', async () => {
    await app.openAccount(SECTION)
    await back()
    await app.button('Add account').waitFor()
    await back()
    await app.button('Add app').waitFor()
    await back()
    await isHome()
    await back()
    expect(app.page.url()).toBe('about:blank')
  })

  it("matches the app's own back button", async () => {
    await app.openAccount(SECTION)
    await app.tap('‹ Shop')
    await back()
    await app.button('Add app').waitFor()
    await app.page.locator('.back').click()
    await isHome()
    await back()
    expect(app.page.url()).toBe('about:blank')
  })

  it('returns to the search it came from', async () => {
    await app.field('Search passwords').fill('personal')
    await app.page.locator('.result').click()
    await app.button('Edit').waitFor()
    await back()
    await isHome()
    expect(await app.field('Search passwords').inputValue()).toBe('personal')
  })

  it('closes an open sheet and stays on the screen', async () => {
    await app.tap('New section')
    await back()
    await sheet('New section').waitFor({ state: 'detached' })
    await isHome()
    await app.openAccount(SECTION)
    await app.tap('Add field')
    await back()
    await sheet('What do you want to add?').waitFor({ state: 'detached' })
    await app.button('Edit').waitFor()
  })

  it('keeps the unsaved-changes question, however often it is pressed', async () => {
    await app.openAccount(SECTION)
    await app.tap('Edit')
    await app.field('Email').fill('typed@example.com')
    for (let i = 0; i < 2; i++) {
      await back()
      await sheet("Your changes aren't saved").waitFor()
      await back()
      await sheet("Your changes aren't saved").waitFor({ state: 'detached' })
      expect(await app.field('Email').inputValue()).toBe('typed@example.com')
    }
    // Stayed on the same step, without adding another one for this screen.
    const { steps } = await app.notes()
    expect(steps.filter((step) => step.includes('3'))).toHaveLength(1)
    await back()
    await app.tap('Discard changes')
    await app.button('Add account').waitFor()
    await back()
    await app.button('Add app').waitFor()
  })

  it('saves first if asked to', async () => {
    await app.openAccount(SECTION)
    await app.tap('Edit')
    await app.field('Email').fill('saved@example.com')
    await back()
    await app.tap('Save changes')
    await app.button('Add account').waitFor()
    await app.text('saved@example.com').waitFor()
  })

  it('saves a changed name on the way, and stays if that fails', async () => {
    await app.page.locator('.section-card').click()
    await app.field('Section name').fill('Renamed')
    await app.offline()
    await back()
    await app.text(/Can't connect/).waitFor()
    expect(await app.field('Section name').inputValue()).toBe('Renamed')
    await app.online()
    await app.field('Section name').fill(SECTION)
    await back()
    await isHome()
    await app.text(SECTION).waitFor()
  })

  it('asks about an unsaved order, and otherwise just closes the list', async () => {
    await app.page.locator('.section-card').click()
    await app.tap('Edit order')
    await back()
    await app.button('Edit order').waitFor()
    await app.tap('Edit order')
    await app.tap('Move Second up')
    await back()
    await app.tap('Leave without saving')
    await app.button('Edit order').waitFor()
  })

  it('works in Settings and on the sign-in screens', async () => {
    await app.tap('Settings')
    await app.page.getByRole('button', { name: /^Change password/ }).click()
    await back()
    await app.heading('Settings').waitFor()
    await back()
    await isHome()
    await app.tap('Lock')
    await app.tap('Forgot your password?')
    await back()
    await app.heading('Welcome back').waitFor()
    await app.tap('Create an account')
    await back()
    await app.heading('Welcome back').waitFor()
  })

  it('asks before leaving a recovery key that is shown only once', async () => {
    await app.tap('Settings')
    await app.page.getByRole('button', { name: /^New recovery key/ }).click()
    await app.field('Current password').fill(PASSWORD)
    await app.tap('Make new key')
    await app.heading('Save your recovery key').waitFor()
    await back()
    await sheet('Is your recovery key saved?').waitFor()
    await app.tap("Yes, it's saved")
    await isHome()
  })

  it('ignores the Forward button', async () => {
    await app.openAccount(SECTION)
    await back()
    await app.settle()
    await app.page.goForward()
    await app.settle()
    await app.button('Add account').waitFor()
    await back()
    await app.button('Add app').waitFor()
  })

  it('puts nothing but a number in the history, and never changes the address', async () => {
    await app.openAccount(SECTION)
    await app.tap('Add field')
    await app.settle()
    const { steps } = await app.notes()
    expect(steps).toEqual([1, 2, 3, 4].map((depth) => JSON.stringify([{ depth }, ''])))
    const devtools = await app.page.context().newCDPSession(app.page)
    const { entries } = await devtools.send('Page.getNavigationHistory')
    for (const { url, title } of entries.filter((entry) => entry.url !== 'about:blank')) {
      expect([url, title]).toEqual([inject('appUrl'), 'Password manager'])
    }
  })
})
