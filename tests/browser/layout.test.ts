import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { App, openBrowser } from './app.ts'

const SIZES = [
  { name: 'small phone', width: 320, height: 568, menu: false },
  { name: 'phone', width: 390, height: 844, menu: false },
  { name: 'tablet', width: 768, height: 1024, menu: false },
  { name: 'small desktop', width: 900, height: 700, menu: true },
  { name: 'desktop', width: 1440, height: 900, menu: true },
]
let browser: Browser
let app: App
const menu = () => app.page.getByRole('navigation', { name: 'Sections' })
const item = (name: string | RegExp) => menu().getByRole('button', { name })
const current = () => menu().locator('[aria-current]').innerText()
const press = async (...keys: string[]) => {
  for (const key of keys) await app.page.keyboard.press(key)
}
const focused = () => app.page.evaluate(() => {
  const { ariaLabel, id, textContent } = document.activeElement as HTMLElement
  return ariaLabel ?? (id || textContent)
})

beforeAll(async () => {
  browser = await openBrowser()
  app = await App.open(browser, 'fake.layout')
  await app.signUp()
  await app.addAccount('First section', { Email: 'a@example.com' })
  await app.goHome()
  await app.addSection('Second section with quite a long name')
  await app.page.locator('.back').click()
})
afterAll(() => browser?.close())

describe('every size', () => {
  it.each(SIZES)('fits a $name, with the menu only on wide screens', async ({ width, height, menu: expected }) => {
    await app.page.setViewportSize({ width, height })
    const check = async () => {
      await menu().waitFor({ state: expected ? 'visible' : 'detached' })
      const { wide, covered } = await app.page.evaluate(() => {
        const side = document.querySelector('.side-menu')?.getBoundingClientRect().right ?? 0
        const parts = [...document.querySelectorAll('.screen button, .screen input, .screen h1, .bottom-bar')]
        const boxes = parts.map((part) => part.getBoundingClientRect()).filter((box) => box.width > 0)
        return {
          wide: document.documentElement.scrollWidth > innerWidth,
          covered: boxes.filter((box) => box.left < side - 1 || box.right > innerWidth + 1).length,
        }
      })
      expect([wide, covered]).toEqual([false, 0])
    }
    await check()
    await app.openAccount('First section')
    await check()
    await app.tap('Edit')
    await check()
    await app.tap('Done')
    await app.goHome()
    if (expected) await item('Settings').click()
    else await app.tap('Settings')
    await app.heading('Settings').waitFor()
    await check()
    await app.page.locator('.back').click()
  })
})

describe('the side menu', () => {
  beforeAll(() => app.page.setViewportSize({ width: 1280, height: 800 }))

  it('opens any section from any screen and marks where you are', async () => {
    expect(await current()).toBe('All sections')
    await item(/^Second section/).click()
    expect(await current()).toContain('Second section')
    await item(/^First section/).click()
    await app.page.locator('.app-grid button').click()
    await app.page.locator('.row').click()
    await app.button('Edit').waitFor()
    expect(await current()).toContain('First section')
    await item('Settings').click()
    expect(await current()).toBe('Settings')
    await item(/^Second section/).click()
    await app.button('Add app').waitFor()
    await app.back()
    await app.heading('My passwords').waitFor()
  })

  it('asks about unsaved changes, also before locking', async () => {
    await item(/^First section/).click()
    await app.page.locator('.app-grid button').click()
    await app.page.locator('.row').click()
    await app.tap('Edit')
    await app.field('Account name').fill('Changed')
    for (const name of [/^Second section/, 'All sections', 'Settings', 'Lock']) {
      await item(name).click()
      await app.heading("Your changes aren't saved").waitFor()
      await app.tap('Keep editing')
      expect(await app.field('Account name').inputValue()).toBe('Changed')
    }
    await item(/^Second section/).click()
    await app.tap('Save changes')
    await app.button('Add app').waitFor()
    await item(/^First section/).click()
    await app.page.locator('.app-grid button').click()
    await app.page.locator('.row', { hasText: 'Changed' }).waitFor()
  })
})

describe('the keyboard alone', () => {
  it('reaches the menu, a section, a sheet and back, always showing where it is', async () => {
    await item('All sections').click()
    await app.page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await item('All sections').focus()
    await press('Tab')
    expect(await focused()).toContain('First section')
    const outline = () => app.page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
    expect(await outline()).toBe('solid')
    await press('Enter')
    await app.button('Add app').waitFor()
    // Straight to the content, without going through the whole menu.
    await app.page.locator('.skip').focus()
    expect((await app.page.locator('.skip').boundingBox())!.x).toBeGreaterThanOrEqual(0)
    await press('Enter')
    expect(await focused()).toBe('vault')
    await press('Tab', 'Enter')
    await app.heading('My passwords').waitFor()
    // The button used is gone, so the keyboard starts at the new screen.
    expect(await focused()).toBe('vault')

    await app.button('New section').focus()
    await press('Enter')
    await app.heading('New section').waitFor()
    expect(await app.page.evaluate(() => document.activeElement?.closest('dialog') !== null)).toBe(true)
    await press('Escape')
    await app.heading('New section').waitFor({ state: 'detached' })
    expect(await focused()).toBe('New section')
  })

  it('can sign in', async () => {
    await item('Lock').focus()
    await press('Enter')
    await app.heading('Welcome back').waitFor()
    await app.field('Password').focus()
    await app.page.keyboard.type('fake violet stone kite')
    await press('Enter')
    await item(/^First section/).waitFor()
  })
})
