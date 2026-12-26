import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { App, openBrowser, PASSWORD } from './app.ts'

const PASSPHRASE = 'fake lantern copper field'
let browser: Browser
let from: App
let to: App
const folder = mkdtempSync(join(tmpdir(), 'password-manager-files-'))
const exported = join(folder, 'fake.pmexport')

beforeAll(async () => {
  browser = await openBrowser()
  ;[from, to] = await Promise.all([App.open(browser, 'fake.export'), App.open(browser, 'fake.import')])
  await Promise.all([from.signUp(), to.signUp()])
})
afterAll(async () => {
  await browser?.close()
  rmSync(folder, { recursive: true, force: true })
})

async function fillExport(app: App, current: string, passphrase: string, again = passphrase) {
  await app.field('Current password').fill(current)
  await app.field('Export passphrase').fill(passphrase)
  await app.field('Export passphrase again').fill(again)
  await app.tap('Make export file')
}

async function checkFile(app: App, path: string, passphrase: string) {
  await app.page.getByLabel('Export file', { exact: true }).setInputFiles(path)
  await app.field('Export passphrase').fill(passphrase)
  await app.tap('Check the file')
}

const cards = (app: App) => app.page.locator('.section-card').allInnerTexts()

it('exports everything after checking the password and passphrase', async () => {
  await from.addAccount('Fake section', { Password: 'Demo-Only-Pass-1', Notes: 'fake note', 'Custom field': '4821' })
  await from.goHome()
  await from.page.locator('.section-card').click()
  await from.page.getByLabel('Section picture').setInputFiles('public/icon-192.png')
  await from.button('Remove picture').waitFor()
  await from.page.locator('.back').click()

  await from.settings('Export')
  const requests: string[] = []
  from.page.on('request', (request) => requests.push(`${request.url()} ${request.postData()}`))
  for (const [current, passphrase, again, problem] of [
    [PASSWORD, 'short', 'short', /at least 12 characters for your passphrase/],
    [PASSWORD, 'qwerty123456', 'qwerty123456', /passphrase is too common/],
    [PASSWORD, 'my fake.export words', 'my fake.export words', /passphrase can't contain your username/],
    [PASSWORD, PASSPHRASE, 'fake lantern copper', /aren't the same/],
    [PASSWORD, PASSWORD, PASSWORD, /different from your password/],
    ['fake wrong password', PASSPHRASE, PASSPHRASE, /current password isn't right/],
  ] as const) {
    await fillExport(from, current, passphrase, again)
    await from.text(problem).waitFor()
  }
  await fillExport(from, PASSWORD, PASSPHRASE)
  await from.text('It has 1 section, 1 app, 1 account and 1 picture.').waitFor()
  const [download] = await Promise.all([
    from.page.waitForEvent('download'),
    from.page.getByRole('link', { name: 'Save the file' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^passwords-\d{4}-\d\d-\d\d\.pmexport$/)
  await download.saveAs(exported)
  const text = readFileSync(exported, 'latin1')
  for (const secret of ['Fake section', 'Demo-Only-Pass-1', '4821', PASSPHRASE, PASSWORD]) {
    expect(text).not.toContain(secret)
    expect(requests.join('\n')).not.toContain(secret)
  }
})

it('changes nothing for a wrong passphrase, a damaged file or another file', async () => {
  let saves = 0
  await to.page.route('**/api/vault/changes', (route) => (saves++, route.continue()))
  const damaged = join(folder, 'damaged.pmexport')
  const bytes = readFileSync(exported)
  bytes[bytes.length - 100] ^= 1
  writeFileSync(damaged, bytes)
  await to.settings('Import')
  await checkFile(to, exported, 'fake wrong passphrase')
  await to.text(/passphrase isn't right, or the file is damaged. Nothing was changed/).waitFor()
  await checkFile(to, damaged, PASSPHRASE)
  await to.text(/passphrase isn't right, or the file is damaged. Nothing was changed/).waitFor()
  await checkFile(to, 'package.json', PASSPHRASE)
  await to.text(/isn't an export file from this app/).waitFor()
  expect(saves).toBe(0)
})

it('asks first, then adds everything to a new account, including pictures', async () => {
  await checkFile(to, exported, PASSPHRASE)
  await to.heading('Add these to your vault?').waitFor()
  await to.text('1 section, 1 app, 1 account and 1 picture').waitFor()
  await to.tap('Cancel')
  await to.page.locator('.back').click()
  expect(await cards(to)).toEqual([])

  await to.settings('Import')
  await checkFile(to, exported, PASSPHRASE)
  // The connection drops once. Trying again must not add anything twice.
  await to.heading('Add these to your vault?').waitFor()
  await to.offline()
  await to.tap('Add them')
  await to.text(/Can't connect.*Trying again adds only what is missing/).waitFor()
  await to.online()
  await to.tap('Try again')
  await to.text('Added 1 section, 1 app, 1 account and 1 picture').waitFor()

  await to.startAgain()
  expect(await cards(to)).toHaveLength(1)
  const size = () => to.page.locator('.section-card img').evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))
  expect(await size()).toBe(128)
  await to.openAccount('Fake section')
  expect(await to.value('Password')).toBe('Demo-Only-Pass-1')
  expect(await to.value('Notes')).toBe('fake note')
  expect(await to.value('Custom field')).toBe('4821')
})

it('adds beside what is there when imported again', async () => {
  await to.goHome()
  await to.settings('Import')
  await checkFile(to, exported, PASSPHRASE)
  await to.tap('Add them')
  await to.text(/^Added 1 section/).waitFor()
  expect(await cards(to)).toHaveLength(2)
})

it('deletes an account only after the password and a final yes', async () => {
  await from.startAgain()
  await from.settings('Delete account')
  await from.text(/Cloudflare.*keeps backups.*up to 30 days/).waitFor()
  await from.field('Current password').fill('fake wrong password')
  await from.tap('Continue')
  await from.text("Your current password isn't right.").waitFor()
  await from.field('Current password').fill(PASSWORD)
  await from.tap('Continue')
  await from.tap('Keep my account')
  await from.tap('Continue')
  await from.tap('Delete my account')
  await from.text('Your account was deleted').waitFor()
  await from.heading('Welcome back').waitFor()
  await from.field('Username or phone number').fill('fake.export')
  await from.field('Password').fill(PASSWORD)
  await from.tap('Unlock')
  await from.text(/password isn't right/).waitFor()
})
