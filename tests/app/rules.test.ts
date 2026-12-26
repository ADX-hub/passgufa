import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseIdentifier } from '../../shared/identifier.ts'
import { AUTO_LOCK_MS, createAutoLock } from '../../src/account/autoLock.ts'
import { findPasswordProblem } from '../../src/account/passwordRules.ts'

describe('usernames and phone numbers', () => {
  it.each([
    ['Fake.User', 'username', 'fake.user'],
    ['  fake_user-1 ', 'username', 'fake_user-1'],
    ['9876543210', 'phone', '+919876543210'],
    ['98765 43210', 'phone', '+919876543210'],
    ['+91 (98765) 43-210', 'phone', '+919876543210'],
    ['6000000000', 'phone', '+916000000000'],
    ['+1 202 555 0123', 'phone', '+12025550123'],
    ['\uff19\uff18\uff17\uff16\uff15\uff14\uff13\uff12\uff11\uff10', 'phone', '+919876543210'],
  ])('reads "%s" as a %s', (input, type, value) => {
    expect(parseIdentifier(input)).toEqual({ type, value })
  })

  it.each(['', 'ab', 'a'.repeat(33), 'fake user', 'fake@example.com', '5876543210', '919876543210', '09876543210', '+0123456789', '+1234567890123456', '...', '++919876543210'])(
    'refuses "%s"',
    (input) => expect(parseIdentifier(input)).toBeNull(),
  )
})

describe('password rules', () => {
  const user = parseIdentifier('fake.user')
  const phone = parseIdentifier('9876543210')

  it.each(['fake river lamp orbit', '            1a2b', '\u{1f511}\u{1f333}\u{1f30a}\u{1f525}\u{1f319}\u{1f353}abcdef', 'नमस्ते दुनिया १२३'])(
    'accepts "%s"',
    async (password) => expect(await findPasswordProblem(password, user)).toBeNull(),
  )

  it('needs 12 characters, counting an emoji as one', async () => {
    expect(await findPasswordProblem('short pass1', user)).toContain('12 characters')
    expect(await findPasswordProblem('\u{1f511}\u{1f333}\u{1f30a}\u{1f525}\u{1f319}\u{1f353}', user)).toContain('12')
  })

  it.each(['q1w2e3r4t5y6', 'Q1W2E3R4T5Y6', '123456789123', 'QwErTy123456', 'aaaaaaaaaaaaaaaa', 'abababababab', '\uff511w2e3r4t5y6'])(
    'refuses the common password "%s"',
    async (password) => expect(await findPasswordProblem(password, null)).toMatch(/too common/),
  )

  it('has nothing shaped like an email address in the list of common passwords', () => {
    const entries = readFileSync('src/account/commonPasswords.txt', 'utf8').split(/\r?\n/)
    expect(entries.length).toBeGreaterThan(28_000)
    // Also catches "@example.com" alone. Only the number is shown, never the entries.
    expect(entries.filter((entry) => /@.*\./.test(entry)).length).toBe(0)
  })

  it('refuses the username in any capitals', async () => {
    expect(await findPasswordProblem('my FAKE.User secret', user)).toContain('username')
  })

  it.each(['river 9876543210 lamp', '98765-43210 river', '+91 98765 43210 lamp', '9 8 7 6 5 4 3 2 1 0 lamp'])(
    'refuses the phone number in "%s"',
    async (password) => expect(await findPasswordProblem(password, phone)).toContain('phone number'),
  )
})

describe('auto-lock', () => {
  function setup() {
    const state = { time: 1_000_000, locks: 0 }
    const autoLock = createAutoLock(
      () => state.locks++,
      () => state.time,
    )
    return { state, autoLock }
  }

  it('locks after 5 minutes without activity, once', () => {
    const { state, autoLock } = setup()
    state.time += AUTO_LOCK_MS - 1
    expect(autoLock.check()).toBe(false)
    state.time += 1
    expect(autoLock.check()).toBe(true)
    expect(autoLock.check()).toBe(true)
    expect(state.locks).toBe(1)
    expect(AUTO_LOCK_MS).toBe(300_000)
  })

  it('waits longer after activity', () => {
    const { state, autoLock } = setup()
    state.time += 200_000
    autoLock.activity()
    state.time += 200_000
    expect(autoLock.check()).toBe(false)
  })

  it('locks when the first sign of life after a long pause is a tap', () => {
    const { state, autoLock } = setup()
    state.time += 60 * 60 * 1000 // Timers were paused, so nothing has checked yet.
    autoLock.activity()
    expect(state.locks).toBe(1)
  })

  it('locks if the clock was turned back', () => {
    const { state, autoLock } = setup()
    state.time -= 60_000
    expect(autoLock.check()).toBe(true)
  })
})

describe('browser code', () => {
  it('never uses browser storage, logging or web addresses for data', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name))
    expect(files.length).toBeGreaterThan(10)
    const banned =
      /localStorage|sessionStorage|indexedDB|document\.cookie|console\.|history\.|location\.|URLSearchParams|caches\b|dangerouslySetInnerHTML|innerHTML/
    for (const file of files) {
      let code = readFileSync(`src/${file}`, 'utf8')
      if (file.endsWith('backButton.ts')) {
        // The one file that may use the history, and only to count steps.
        for (const allowed of ["history.pushState({ depth }, '')", 'history.go(by)', 'depthOf(history.state)', "history.scrollRestoration = 'manual'"]) {
          expect(code).toContain(allowed)
          code = code.replaceAll(allowed, '')
        }
      }
      if (file.endsWith('appUpdate.ts')) {
        // Only after the user taps Update. It gives no address.
        expect(code.split('location.reload()')).toHaveLength(2)
        code = code.replace('location.reload()', '')
      }
      expect(code, file).not.toMatch(banned)
    }
  })
})
