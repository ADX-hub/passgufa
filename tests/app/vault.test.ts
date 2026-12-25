import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUTO_LOCK_MS, createAutoLock } from '../../src/account/autoLock.ts'
import { toBase64Url } from '../../src/crypto/bytes.ts'
import { BRAND_ICONS } from '../../src/vault/brandIcons.ts'
import { CLEAR_AFTER_MS, createClipboard } from '../../src/vault/clipboard.ts'
import { findBrandIcon, initials, inkFor } from '../../src/vault/icons.ts'
import { merge, readVaultValue, type Account, type App } from '../../src/vault/model.ts'
import { checkPicture, MAX_PICTURE_BYTES } from '../../src/vault/pictures.ts'
import { newOrders } from '../../src/vault/tree.ts'
import { safeWebsite } from '../../src/vault/website.ts'

const APP: App = { kind: 'app', sectionId: 's', name: 'X', order: 0, pictureId: null, icon: null, color: '#51459B' }
const ACCOUNT: Account = { kind: 'account', appId: 'a', name: 'Personal', order: 1, fields: [{ id: 'f', type: 'email', value: '' }] }

describe('checking decrypted items', () => {
  const jpeg = toBase64Url(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]))
  it.each<[string, unknown]>([
    ['section', { kind: 'section', name: 'Bills', order: -1.5, pictureId: 'p' }],
    ['app', APP],
    ['account', ACCOUNT],
    ['custom field', { ...ACCOUNT, fields: [{ id: 'f', type: 'custom', label: 'PIN', value: '1' }] }],
    ['picture', { kind: 'picture', type: 'image/jpeg', data: jpeg }],
  ])('accepts a good %s', (_name, value) => expect(readVaultValue(value)).toEqual(value))

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['a list', []],
    ['a kind from the prototype', { kind: 'constructor' }],
    ['a missing part', { kind: 'section', name: 'x', order: 1 }],
    ['an extra part', { ...APP, extra: 1 }],
    ['a name that is not text', { ...APP, name: {} }],
    ['an order that is not a number', { ...APP, order: '1' }],
    ['an endless order', { ...APP, order: Infinity }],
    ['a color that is really a style', { ...APP, color: 'red;background:url(//evil)' }],
    ['fields that are not a list', { ...ACCOUNT, fields: {} }],
    ['an unknown field type', { ...ACCOUNT, fields: [{ id: 'f', type: 'toString', value: '' }] }],
    ['a custom field with no label', { ...ACCOUNT, fields: [{ id: 'f', type: 'custom', value: '' }] }],
    ['two fields with one ID', { ...ACCOUNT, fields: [...ACCOUNT.fields, ...ACCOUNT.fields] }],
    ['a picture of another type', { kind: 'picture', type: 'image/png', data: jpeg }],
    ['a picture that is not base64url', { kind: 'picture', type: 'image/png', data: '!' }],
  ])('refuses %s', (_name, value) => expect(readVaultValue(value)).toBeNull())
})

describe('combining edits', () => {
  it('keeps both when they touch different things', () => {
    expect(merge(APP, { ...APP, name: 'Mine' }, { ...APP, pictureId: 'p', order: 9 })).toEqual({ ...APP, name: 'Mine', pictureId: 'p', order: 9 })
  })
  it('refuses to guess when both changed the same thing', () => {
    expect(merge(APP, { ...APP, name: 'Mine' }, { ...APP, name: 'Theirs' })).toBeNull()
  })
  it("treats an account's name and fields as one thing", () => {
    expect(merge(ACCOUNT, { ...ACCOUNT, name: 'Mine' }, { ...ACCOUNT, fields: [] })).toBeNull()
  })
})

describe('website links', () => {
  it.each([
    ['https://example.com', 'https://example.com/'],
    [' HTTP://example.com/a?b#c ', 'http://example.com/a?b#c'],
  ])('opens %s', (value, address) => expect(safeWebsite(value)).toBe(address))

  it.each([
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)',
    'javascript:alert(1)//https://example.com', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///C:/x', 'blob:https://example.com/x',
    'ftp://example.com', '//example.com', 'example.com', 'https:example.com', 'https://', 'https:// bad host', '',
  ])('does not open %j', (value) => expect(safeWebsite(value)).toBeNull())
})

describe('pictures', () => {
  const file = (bytes: number[] | string, type = 'image/png') => new Blob([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], { type })
  it('goes by the contents, not the name or claimed type', async () => {
    expect(await checkPicture(file([0xff, 0xd8, 0xff, 0xe1], 'text/plain'))).toBe('image/jpeg')
    expect(await checkPicture(file('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp')
  })
  it.each([
    ['SVG', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
    ['GIF', 'GIF89a......'],
    ['a sound file', 'RIFF\0\0\0\0WAVEfmt '],
    ['an empty file', ''],
  ])('refuses %s, even if it claims to be a PNG', async (_name, contents) => {
    await expect(checkPicture(file(contents))).rejects.toThrow('Choose a PNG, JPEG or WebP picture.')
  })
  it('refuses files over 10 MB', async () => {
    const big = new Blob([new Uint8Array([0xff, 0xd8, 0xff]), new Uint8Array(MAX_PICTURE_BYTES)])
    await expect(checkPicture(big)).rejects.toThrow('too big')
  })
})

describe('order numbers', () => {
  const apply = (sequence: { id: string; order: number }[]) => {
    const changed = newOrders(sequence)
    const orders = sequence.map((item) => changed.get(item.id) ?? item.order)
    expect(orders.every((order, i) => i === 0 || order > orders[i - 1])).toBe(true)
    return [...changed.keys()]
  }
  const list = (text: string) => [...text].map((id) => ({ id, order: id.charCodeAt(0) - 97 }))
  it.each([
    ['abcde', ''], ['bacde', 'b'], ['bcdea', 'a'], ['eabcd', 'e'], ['acdbe', 'b'],
  ])('puts %s in order by changing only "%s"', (sequence, changed) => expect(apply(list(sequence)).length).toBe(changed.length))
  it('copes with equal numbers and any shuffle', () => {
    apply([{ id: 'a', order: 0 }, { id: 'b', order: 0 }, { id: 'c', order: 0 }])
    apply(list('ecadb'))
    apply(list('edcba'))
  })
  it('starts afresh when numbers run out of room', () => {
    let items = [{ id: 'a', order: 0 }, { id: 'b', order: 1 }, { id: 'c', order: 2 }]
    for (let i = 0; i < 200; i++) {
      const sequence = [items[0], items[2], items[1]]
      apply(sequence)
      const changed = newOrders(sequence)
      items = sequence.map((item) => ({ id: item.id, order: changed.get(item.id) ?? item.order }))
    }
  })
})

describe('icons', () => {
  it.each([
    ['Instagram', 'instagram'], ['instagram.com', 'instagram'], ['Instagram for work', 'instagram'], ['x', 'x'], ['Twitter', 'x'],
    ['LinkedIn', 'linkedin'], ['Google Drive backup', 'googledrive'], ['AT&T', 'atandt'], ['YouTube', 'youtube'], ['Gmail', 'gmail'], ['Facebook', 'facebook'],
    ['X factor', null], ['Work email', null], ['', null], ['मेरा ऐप', null],
  ])('matches "%s" to %s', (name, id) => expect(findBrandIcon(name)).toBe(id))
  it('are complete, and only letters show without one', () => {
    for (const icon of BRAND_ICONS) {
      expect(icon.color).toMatch(/^#[0-9A-F]{6}$/i)
      expect(icon.path).toMatch(/^[\d\sa-zA-Z.,-]+$/)
    }
    expect(new Set(BRAND_ICONS.map((icon) => icon.id)).size).toBe(BRAND_ICONS.length)
    expect([initials(' Work email'), initials('🔑🌳x')]).toEqual(['Wo', '🔑🌳'])
    expect([inkFor('#51459B'), inkFor('#FFFC00')]).toEqual(['#FFFFFF', '#14211D'])
  })
})

describe('clipboard', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('clears a copied password after 30 seconds, but nothing else', async () => {
    const write = vi.fn<(text: string) => Promise<void>>().mockResolvedValue()
    const clipboard = createClipboard(write)
    await clipboard.copy('fake-pass', true)
    await vi.advanceTimersByTimeAsync(CLEAR_AFTER_MS - 1)
    expect(write).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(write).toHaveBeenLastCalledWith(' ')
    await clipboard.copy('fake@example.com', false)
    await vi.advanceTimersByTimeAsync(CLEAR_AFTER_MS * 2)
    expect(write).toHaveBeenLastCalledWith('fake@example.com')
  })

  it('leaves something copied later alone', async () => {
    const write = vi.fn<(text: string) => Promise<void>>().mockResolvedValue()
    const clipboard = createClipboard(write)
    await clipboard.copy('fake-pass', true)
    await clipboard.copy('fake@example.com', false)
    await vi.advanceTimersByTimeAsync(CLEAR_AFTER_MS)
    expect(write).toHaveBeenLastCalledWith('fake@example.com')
  })

  it('tries again on return if the browser refused', async () => {
    const write = vi.fn<(text: string) => Promise<void>>().mockResolvedValueOnce().mockRejectedValueOnce(new Error('not focused')).mockResolvedValue()
    const clipboard = createClipboard(write)
    await clipboard.copy('fake-pass', true)
    clipboard.returned()
    expect(write).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(CLEAR_AFTER_MS)
    clipboard.returned()
    expect(write).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(0)
    clipboard.returned()
    expect(write).toHaveBeenCalledTimes(3)
  })
})

describe('lock warning', () => {
  it('counts down the last 30 seconds without delaying the lock', () => {
    let time = 0
    const lock = vi.fn()
    const autoLock = createAutoLock(lock, () => time)
    time = AUTO_LOCK_MS - 30_001
    expect(autoLock.warning()).toBeNull()
    time = AUTO_LOCK_MS - 30_000
    expect(autoLock.warning()).toBe(30)
    time = AUTO_LOCK_MS - 1
    expect([autoLock.check(), autoLock.warning()]).toEqual([false, 1])
    time = AUTO_LOCK_MS
    expect(autoLock.check()).toBe(true)
    expect(lock).toHaveBeenCalledOnce()
    expect(autoLock.warning()).toBeNull()
  })
  it('goes away after activity', () => {
    let time = AUTO_LOCK_MS - 10_000
    const autoLock = createAutoLock(() => {}, () => time - 0)
    time += AUTO_LOCK_MS - 10_000
    expect(autoLock.warning()).toBe(10)
    autoLock.activity()
    expect(autoLock.warning()).toBeNull()
  })
})
