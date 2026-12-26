import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, inject, it } from 'vitest'
import { App, openBrowser, PASSWORD } from './app.ts'

const NOTICE = "Demo project, not independently security-checked. Don't store real passwords."
const STATUS = '**/api/auth/signup'

let browser: Browser
beforeAll(async () => void (browser = await openBrowser()))
afterAll(() => browser?.close())

it('closes sign-ups in every build that does not ask for them, and gives it no web address', () => {
  const { env, workersDev, previewUrls } = inject('ordinaryBuild')
  expect(env.SIGN_UPS.value).toBe('closed')
  expect(env.DB.id).toBe('00000000-0000-4000-8000-000000000000')
  expect([workersDev, previewUrls]).toEqual([false, false])
})

it('shows the demo notice on the sign-up screen only', async () => {
  const app = await App.open(browser, 'fake.notice')
  await app.heading('Welcome back').waitFor()
  expect(await app.text(NOTICE).count()).toBe(0)
  await app.tap('Create an account')
  await app.text(NOTICE).waitFor()
  await app.tap('I already have an account')
  await app.heading('Welcome back').waitFor()
  expect(await app.text(NOTICE).count()).toBe(0)
})

it('says that sign-ups are closed, and still lets people in', async () => {
  const app = await App.open(browser, 'fake.closed')
  await app.signUp()
  await app.tap('Lock')
  await app.page.route(STATUS, (route) => route.fulfill({ json: { open: false } }))
  await app.tap('Create an account')
  await app.heading('Sign-ups are closed').waitFor()
  expect(await app.page.locator('input').count()).toBe(0)
  await app.back()
  await app.heading('Welcome back').waitFor()
  await app.button('Forgot your password?').waitFor()

  await app.tap('Create an account')
  await app.heading('Sign-ups are closed').waitFor()
  // The keyboard's place is on the only button.
  await app.page.keyboard.press('Enter')
  await app.heading('Welcome back').waitFor()
  await app.signIn()
})

it('says so if they close while the form is being filled in', async () => {
  const app = await App.open(browser, 'fake.closing')
  await app.tap('Create an account')
  await app.button('Create account').waitFor()
  await app.page.route(STATUS, (route) => route.fulfill({ status: 403, json: { error: 'sign_ups_closed' } }))
  await app.field('Username or phone number').fill('fake.closing')
  await app.field('Password').fill(PASSWORD)
  await app.tap('Create account')
  await app.text('Sign-ups are closed.').waitFor()
})

it('does not interrupt someone who signs in while it is still finding out', async () => {
  const app = await App.open(browser, 'fake.slow')
  await app.signUp()
  await app.tap('Lock')
  let answer = () => {}
  await app.page.route(STATUS, async (route) => {
    await new Promise<void>((resolve) => (answer = resolve))
    await route.fulfill({ json: { open: false } })
  })
  await app.tap('Create an account')
  await app.field('Username or phone number').fill('fake.slow')
  await app.field('Password').fill('wrong fake password')
  await app.tap('Unlock')
  await app.text(/isn't right/).waitFor()
  answer()
  await app.settle()
  expect(await app.heading('Welcome back').isVisible()).toBe(true)
  await app.signIn()
})
