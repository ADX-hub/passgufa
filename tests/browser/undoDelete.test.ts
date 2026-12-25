import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { App, openBrowser } from './app.ts'

let browser: Browser
let app: App
let count = 0
let section = ''

beforeAll(async () => {
  browser = await openBrowser()
  app = await App.open(browser, 'fake.delete')
  await app.signUp()
})
afterAll(() => browser?.close())

beforeEach(async () => {
  await app.page.unrouteAll()
  await app.startAgain()
  section = `Section ${++count}.`
})

/** Checks what the database holds, not just what is on screen. */
async function savedValue(label: string): Promise<string> {
  await app.startAgain()
  await app.openAccount(section)
  return app.value(label)
}

const undone = (text: string | RegExp) => app.text(text).waitFor()

describe('undo after deleting', () => {
  it.each([
    ['section', 2],
    ['app', 1],
    ['account', 0],
  ])('brings back a full %s, even if Delete was tapped twice', async (kind, up) => {
    await app.addAccount(section, { Password: 'Old-Fake-8' })
    if (up > 0) await app.tap('‹ Shop')
    if (up > 1) await app.tap(`‹ ${section}`)
    if (up === 0) await app.tap('Edit')
    await app.button(`Delete ${kind}`).evaluate((button: HTMLElement) => {
      button.click()
      button.click()
    })
    await undone(new RegExp(`^${kind} deleted`, 'i'))
    await app.page.waitForTimeout(300)
    await app.tap('Undo')
    await undone(new RegExp(`^${kind} restored`, 'i'))
    expect(await savedValue('Password')).toBe('Old-Fake-8')
  })

  it('brings back an account that was never saved', async () => {
    await app.addSection(section)
    await app.addApp('Shop')
    await app.tap('Add account')
    await app.addField('Email', 'draft@example.com')
    await app.tap('Delete account')
    await app.tap('Undo')
    expect(await app.field('Email').inputValue()).toBe('draft@example.com')
  })

  it('never throws away other typing, and offers the unsaved changes again', async () => {
    await app.addAccount(section, { Email: 'a@example.com' })
    await app.tap('Edit')
    await app.field('Email').fill('unsaved@example.com')
    await app.tap('Delete account')
    await app.tap('Add account')
    await app.field('Account name').fill('Another')
    await app.tap('Undo')
    await undone(/Account restored. Save what you're editing now/)
    expect(await app.field('Account name').inputValue()).toBe('Another')
    await app.tap('Done')
    await app.button('Edit').waitFor()
    await app.tap('Try again')
    expect(await app.field('Email').inputValue()).toBe('unsaved@example.com')
  })

  it('shows a failure even while Settings is open', async () => {
    await app.addAccount(section, { Password: 'Old-Fake-9' })
    await app.tap('‹ Shop')
    await app.tap(`‹ ${section}`)
    await app.tap('Delete section')
    await app.tap('Settings')
    await app.offline()
    await app.tap('Undo')
    await undone(/Can't connect/)
    await app.online()
    await app.tap('Try again')
    await undone('Section restored')
    expect(await savedValue('Password')).toBe('Old-Fake-9')
  })
})
