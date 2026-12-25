import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { App, openBrowser } from './app.ts'

let browser: Browser
let app: App
let count = 0
let section = ''

beforeAll(async () => {
  browser = await openBrowser()
  app = await App.open(browser, 'fake.undo')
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

describe('undo after Done', () => {
  it('brings back and saves a replaced password', async () => {
    await app.addAccount(section, { Password: 'Old-Fake-1' })
    await app.tap('Edit')
    await app.tap('Generate a strong password')
    await app.tap('Done')
    await app.button('Edit').waitFor()
    expect(await app.value('Password')).not.toBe('Old-Fake-1')
    await app.tap('Undo')
    await undone('Password restored')
    expect(await app.value('Password')).toBe('Old-Fake-1')
    expect(await savedValue('Password')).toBe('Old-Fake-1')
  })

  it('brings back and saves a removed field, in its place, even from the home screen', async () => {
    await app.addAccount(section, { Email: 'a@example.com', 'Custom field': '4821', Username: 'fake' })
    await app.tap('Edit')
    await app.tap('Remove Custom field')
    await app.tap('Done')
    await app.button('Edit').waitFor()
    await app.goHome()
    await app.tap('Undo')
    await undone('Custom field restored')
    expect(await savedValue('Custom field')).toBe('4821')
    expect(await app.page.locator('.view-field .label').allInnerTexts()).toEqual(['Email', 'Custom field', 'Username'])
  })

  it('waits for a save that is still going', async () => {
    await app.addAccount(section, { Password: 'Old-Fake-2' })
    await app.tap('Edit')
    await app.tap('Generate a strong password')
    await app.onSave(async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800))
      await route.continue()
    })
    await app.tap('Done')
    await app.button('Saving…').waitFor()
    await app.tap('Undo')
    await undone('Password restored')
    expect(await savedValue('Password')).toBe('Old-Fake-2')
  })

  it('shows an error if it cannot be saved, and can be tried again', async () => {
    await app.addAccount(section, { Password: 'Old-Fake-3' })
    await app.tap('Edit')
    await app.tap('Generate a strong password')
    await app.tap('Done')
    await app.button('Edit').waitFor()
    await app.offline()
    await app.tap('Undo')
    await undone(/Can't connect/)
    // Still there on another screen, and locking asks first.
    await app.goHome()
    await app.tap('Lock')
    await undone(/Something you undid isn't saved yet/)
    await app.tap('Keep editing')
    await app.online()
    await app.tap('Try again')
    await undone('Password restored')
    expect(await savedValue('Password')).toBe('Old-Fake-3')
  })

  it('asks before replacing a change made on another device', async () => {
    await app.addAccount(section, { Password: 'Old-Fake-4' })
    const rival = await App.open(browser, 'fake.undo')
    await rival.signIn()
    await rival.openAccount(section)
    await rival.tap('Edit')
    await rival.field('Password').fill('Rival-1')
    await app.tap('Edit')
    await app.tap('Generate a strong password')
    await app.tap('Done')
    await app.button('Edit').waitFor()
    await rival.tap('Done')
    await rival.tap('Keep mine')
    await rival.button('Edit').waitFor()
    await rival.page.context().close()
    await app.tap('Undo')
    await undone('This account was changed twice')
    await app.tap('Keep the other one')
    expect(await savedValue('Password')).toBe('Rival-1')
  })

  it('leaves alone what is being typed in a new round of editing', async () => {
    await app.addAccount(section, { Email: 'a@example.com', Password: 'Old-Fake-5' })
    await app.tap('Edit')
    await app.tap('Generate a strong password')
    await app.tap('Done')
    await app.tap('Edit')
    // The cursor must not jump into the field that was added last.
    await app.settle()
    expect(await app.page.evaluate(() => document.activeElement?.tagName)).not.toBe('INPUT')
    await app.field('Email').fill('typing@example.com')
    await app.tap('Undo')
    await undone('Password restored')
    expect(await app.field('Email').inputValue()).toBe('typing@example.com')
    expect(await app.field('Password').inputValue()).toBe('Old-Fake-5')
    // Saved already, without waiting for Done, and Done does not clash with it.
    await app.tap('Done')
    await app.button('Edit').waitFor()
    expect(await savedValue('Password')).toBe('Old-Fake-5')
    expect(await app.value('Email')).toBe('typing@example.com')
  })
})

describe('undo when Done did not save', () => {
  it('changes what is on screen, and Try again saves that', async () => {
    await app.addAccount(section, { Email: 'a@example.com', Password: 'Old-Fake-6' })
    await app.tap('Edit')
    await app.tap('Generate a strong password')
    await app.offline()
    await app.tap('Done')
    await undone(/Can't connect/)
    await app.tap('Undo')
    await app.field('Email').fill('newer@example.com')
    await app.online()
    await app.tap('Try again')
    await app.button('Edit').waitFor()
    expect(await savedValue('Password')).toBe('Old-Fake-6')
    expect(await app.value('Email')).toBe('newer@example.com')
  })

  it('is no longer offered once the changes were discarded', async () => {
    await app.addAccount(section, { Password: 'Old-Fake-7' })
    await app.tap('Edit')
    await app.tap('Remove Password')
    await app.tap('‹ Shop')
    await app.tap('Discard changes')
    await app.button('Add account').waitFor()
    expect(await app.button('Undo').count()).toBe(0)
    expect(await savedValue('Password')).toBe('Old-Fake-7')
  })
})
