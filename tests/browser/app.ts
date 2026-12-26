import { chromium, type Browser, type Page, type Route } from 'playwright-core'
import { inject } from 'vitest'

export const PASSWORD = 'fake violet stone kite'

export async function openBrowser(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chrome' })
  } catch {
    return await chromium.launch({ channel: 'msedge' })
  }
}

/** Things the test page notes down, so that a test can check them. */
interface Notes {
  copied: string[]
  steps: string[]
}

interface Options {
  width?: number
  height?: number
  url?: string
  /** Off by default, as it would hide requests from tests that hold them up. */
  serviceWorker?: boolean
}

export const PHONE = { width: 390, height: 844 }

/** The app as one user sees it, in a phone-sized window unless told otherwise. */
export class App {
  readonly page: Page
  private name: string

  private constructor(page: Page, name: string) {
    this.page = page
    this.name = name
  }

  static async open(browser: Browser, name: string, fakeClock = false, options: Options = {}): Promise<App> {
    const { width, height, url, serviceWorker } = { ...PHONE, url: inject('appUrl'), ...options }
    const context = await browser.newContext({
      viewport: { width, height },
      serviceWorkers: serviceWorker ? 'allow' : 'block',
      // Its own made-up address, so that groups of tests do not use up each other's sign-in limit.
      extraHTTPHeaders: { 'cf-connecting-ip': `203.0.113.${[...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 250}` },
    })
    context.setDefaultTimeout(8000)
    await context.addInitScript(() => {
      const notes: Notes = { copied: [], steps: [] }
      Object.assign(window, { notes })
      // Never touches the computer's real clipboard.
      navigator.clipboard.writeText = async (text) => void notes.copied.push(text)
      const { pushState, replaceState } = History.prototype
      History.prototype.pushState = function (...args) {
        notes.steps.push(JSON.stringify(args))
        pushState.apply(this, args)
      }
      History.prototype.replaceState = function (...args) {
        notes.steps.push(JSON.stringify(args))
        replaceState.apply(this, args)
      }
    })
    const page = await context.newPage()
    // Before the app starts, as it holds on to the clock it finds.
    if (fakeClock) await page.clock.install()
    // A page to come from, so that leaving the app by mistake is noticed.
    await page.goto('about:blank')
    await page.goto(url)
    return new App(page, name)
  }

  notes = () => this.page.evaluate(() => (window as unknown as { notes: Notes }).notes)
  button = (name: string) => this.page.getByRole('button', { name, exact: true })
  heading = (name: string) => this.page.getByRole('heading', { name, exact: true })
  text = (text: string | RegExp) => this.page.getByText(text)
  field = (name: string) => this.page.getByLabel(name, { exact: true })
  tap = (name: string) => this.button(name).click()
  back = () => this.page.goBack({ waitUntil: 'commit' })
  /** Lets the app finish moving through the browser's history. */
  settle = () => this.page.waitForTimeout(150)

  async signUp(): Promise<void> {
    await this.tap('Create an account')
    await this.field('Username or phone number').fill(this.name)
    await this.field('Password').fill(PASSWORD)
    await this.tap('Create account')
    await this.tap("I've saved it")
    await this.tap("Yes, it's saved")
    await this.heading('My passwords').waitFor()
  }

  /** Opens Settings, then one of its pages. */
  async settings(name: string): Promise<void> {
    await this.tap('Settings')
    await this.page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
  }

  async signIn(): Promise<void> {
    await this.field('Username or phone number').fill(this.name)
    await this.field('Password').fill(PASSWORD)
    await this.tap('Unlock')
    await this.button('New section').waitFor()
  }

  /** Drops everything in memory, so what is shown next came from the database. */
  async startAgain(): Promise<void> {
    await this.settle()
    await this.page.goto('about:blank')
    await this.page.goto(inject('appUrl'))
    await this.signIn()
  }

  async addSection(name: string): Promise<void> {
    await this.tap('New section')
    await this.field('Section name').fill(name)
    await this.tap('Create')
    await this.button('Add app').waitFor()
  }

  async addApp(name: string): Promise<void> {
    await this.tap('Add app')
    await this.field('Or type any other name').fill(name)
    await this.tap('Create')
    await this.button('Add account').waitFor()
  }

  async addField(type: string, value: string): Promise<void> {
    await this.tap('Add field')
    await this.tap(type)
    await this.field(type).fill(value)
  }

  /** Makes a section, app and account, and shows the saved account. */
  async addAccount(section: string, fields: Record<string, string>): Promise<void> {
    await this.addSection(section)
    await this.addApp('Shop')
    await this.tap('Add account')
    await this.field('Account name').fill('Personal')
    for (const [type, value] of Object.entries(fields)) await this.addField(type, value)
    await this.tap('Done')
    await this.button('Edit').waitFor()
  }

  async openAccount(section: string): Promise<void> {
    await this.page.locator('.section-card', { hasText: section }).click()
    await this.page.locator('.app-grid button', { hasText: 'Shop' }).click()
    await this.page.locator('.row', { hasText: 'Personal' }).click()
    await this.button('Edit').waitFor()
  }

  async goHome(): Promise<void> {
    for (const name of ['‹ Shop', '‹ All sections']) {
      if (name === '‹ All sections') await this.page.locator('.back').click()
      else await this.tap(name)
    }
    await this.page.locator('.back', { hasText: 'All sections' }).click()
    await this.heading('My passwords').waitFor()
  }

  /** What a saved field holds, as shown on the account's screen. */
  async value(label: string): Promise<string> {
    const show = this.button(`Show ${label}`)
    if (await show.isVisible()) await show.click()
    return this.page.locator('.view-field', { has: this.page.getByText(label, { exact: true }) }).locator('.value').innerText()
  }

  /** Runs before each save reaches the server. */
  onSave = (handler: (route: Route) => Promise<void>) => this.page.route('**/api/vault/changes', handler)
  offline = () => this.onSave((route) => route.abort())
  online = () => this.page.unroute('**/api/vault/changes')
}
