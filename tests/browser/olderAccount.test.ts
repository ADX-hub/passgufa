import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import older from '../fixtures/olderAccount.json' with { type: 'json' }
import { App, openBrowser } from './app.ts'

// An account and an export file made by the app as it was on 26 December 2026,
// before the demo was added. If these fail, a change has broken people's data.
// Never make the fixtures again to get this to pass.

let browser: Browser
beforeAll(async () => void (browser = await openBrowser()))
afterAll(() => browser?.close())

async function signIn(app: App, password: string) {
  await app.field('Username or phone number').fill(older.username)
  await app.field('Password').fill(password)
  await app.tap('Unlock')
  await app.heading('My passwords').waitFor()
  await app.button('New section').waitFor()
}

async function checkContents(app: App) {
  const image = app.page.locator('.section-card img').first()
  expect(await image.evaluate((one: HTMLImageElement) => one.decode().then(() => one.naturalWidth))).toBe(128)
  await app.page.locator('.section-card').last().click()
  await app.page.locator('.app-grid button', { hasText: 'Shop' }).click()
  await app.page.locator('.row', { hasText: 'Personal' }).click()
  await app.button('Edit').waitFor()
  expect(await app.value('Password')).toBe('Fake-Older-Pass-1')
  expect(await app.value('Notes')).toBe('fake older note, edited')
  expect(await app.value('Custom field')).toBe('4821')
}

it('still opens an account from before, with everything in it, and can change it', async () => {
  const app = await App.open(browser, 'older.account')
  await signIn(app, older.password)
  expect(await app.text(/couldn't be opened/).count()).toBe(0)
  await checkContents(app)
  await app.tap('Edit')
  await app.field('Account name').fill('Personal, renamed')
  await app.tap('Done')
  await app.button('Edit').waitFor()
  await app.page.reload()
  await signIn(app, older.password)
  await checkContents(app)
  await app.heading('Personal, renamed').waitFor()
})

it('still opens an export file from before, and its recovery key still works', async () => {
  const app = await App.open(browser, 'older.recovery')
  await app.tap('Forgot your password?')
  await app.field('Username or phone number').fill(older.username)
  await app.field('Recovery key').fill(older.recoveryKey)
  await app.field('New password').fill('fake newer marble cloud')
  await app.page.locator('button.primary').click()
  await app.tap("I've saved it")
  await app.tap("Yes, it's saved")
  await app.button('New section').waitFor()
  await app.settings('Import')
  await app.page.getByLabel('Export file', { exact: true }).setInputFiles('tests/fixtures/older.pmexport')
  await app.field('Export passphrase').fill(older.exportPassphrase)
  await app.tap('Check the file')
  await app.tap('Add them')
  await app.text('Added 1 section, 1 app, 1 account and 1 picture').waitFor()
  await app.page.reload()
  await signIn(app, 'fake newer marble cloud')
  expect(await app.page.locator('.section-card').count()).toBe(2)
  await checkContents(app)
})
