import { fromBase64Url } from '../crypto/bytes.ts'

// What is inside the encrypted items. The server never sees any of this.

export interface Section {
  kind: 'section'
  name: string
  order: number
  pictureId: string | null
}

export interface App {
  kind: 'app'
  sectionId: string
  name: string
  order: number
  pictureId: string | null
  /** The ID of a bundled brand icon. */
  icon: string | null
  color: string
}

export interface PlainField {
  id: string
  type: 'email' | 'phone' | 'username' | 'password' | 'website' | 'notes'
  value: string
}

export interface CustomField {
  id: string
  type: 'custom'
  label: string
  value: string
}

export type Field = PlainField | CustomField
export type FieldType = Field['type']

export interface Account {
  kind: 'account'
  appId: string
  name: string
  order: number
  fields: Field[]
}

export type PictureType = 'image/webp' | 'image/png' | 'image/jpeg'

export interface Picture {
  kind: 'picture'
  type: PictureType
  data: string
}

export type Item = Section | App | Account
export type VaultValue = Item | Picture

export const FIELD_LABELS: Record<FieldType, string> = {
  email: 'Email',
  phone: 'Phone number',
  username: 'Username',
  password: 'Password',
  website: 'Website',
  notes: 'Notes',
  custom: 'Custom field',
}

export function fieldLabel(field: Field): string {
  return field.type === 'custom' ? field.label.trim() || FIELD_LABELS.custom : FIELD_LABELS[field.type]
}

/** Passwords and custom fields, as those may hold a PIN or another secret. */
export const isSecret = (field: Field): boolean => field.type === 'password' || field.type === 'custom'

// ---------- Checking decrypted items ----------

type Check = (value: unknown) => boolean

const text: Check = (value) => typeof value === 'string'
const id: Check = (value) => typeof value === 'string' && value.length > 0
const idOrNull: Check = (value) => value === null || id(value)
const order: Check = (value) => typeof value === 'number' && Number.isFinite(value)
const color: Check = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const is =
  (expected: string): Check =>
  (value) =>
    value === expected

/** Extra parts are refused too: dropping them could lose a newer version's data. */
export function hasExactly(value: unknown, checks: Record<string, Check>): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const names = Object.keys(checks)
  return (
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name) && checks[name]((value as Record<string, unknown>)[name]))
  )
}

const plainType: Check = (value) => typeof value === 'string' && value !== 'custom' && Object.hasOwn(FIELD_LABELS, value)

const field: Check = (value) =>
  hasExactly(value, { id, type: plainType, value: text }) ||
  hasExactly(value, { id, type: is('custom'), label: text, value: text })

const fields: Check = (value) =>
  Array.isArray(value) && value.every(field) && new Set(value.map((one: Field) => one.id)).size === value.length

const SHAPES: Record<VaultValue['kind'], Record<string, Check>> = {
  section: { kind: is('section'), name: text, order, pictureId: idOrNull },
  app: { kind: is('app'), sectionId: id, name: text, order, pictureId: idOrNull, icon: idOrNull, color },
  account: { kind: is('account'), appId: id, name: text, order, fields },
  picture: { kind: is('picture'), type: text, data: text },
}

/** Tells the real type from the first bytes, whatever the file is called. */
export function pictureTypeOf(bytes: Uint8Array): PictureType | null {
  const starts = (at: number, ...expected: number[]) => expected.every((byte, i) => bytes[at + i] === byte)
  if (starts(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0, 0x52, 0x49, 0x46, 0x46) && starts(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  return null
}

function isRealPicture(picture: Picture): boolean {
  try {
    return pictureTypeOf(fromBase64Url(picture.data)) === picture.type
  } catch {
    return false
  }
}

/** Returns the item if every part is as expected, or null if anything is not. */
export function readVaultValue(value: unknown): VaultValue | null {
  const kind = (value as { kind?: unknown } | null)?.kind
  if (typeof kind !== 'string' || !Object.hasOwn(SHAPES, kind)) return null
  if (!hasExactly(value, SHAPES[kind as VaultValue['kind']])) return null
  const checked = value as VaultValue
  return checked.kind === 'picture' && !isRealPicture(checked) ? null : checked
}

// ---------- Comparing and merging ----------

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const names = Object.keys(a)
  return (
    names.length === Object.keys(b).length &&
    names.every(
      (name) =>
        Object.hasOwn(b, name) && same((a as Record<string, unknown>)[name], (b as Record<string, unknown>)[name]),
    )
  )
}

/**
 * Combines two edits of the same item when they touched different things, such
 * as a new name here and a new position there. Returns null when both changed
 * the same thing, and then the user must choose. An account's name and fields
 * always count as one thing.
 */
export function merge<T extends Item>(base: Item, mine: T, theirs: Item, clash?: 'prefer mine'): T | null {
  if (base.kind !== mine.kind || theirs.kind !== mine.kind) return null
  const result: Record<string, unknown> = { ...mine }
  const groups = mine.kind === 'account' ? [['name', 'fields'], ['appId'], ['order']] : Object.keys(mine).map((name) => [name])
  for (const group of groups) {
    const part = (item: object) => group.map((name) => (item as Record<string, unknown>)[name])
    if (same(part(theirs), part(base)) || same(part(theirs), part(mine))) continue
    // A clash over position alone is not worth a question. Nothing is lost.
    if (!same(part(mine), part(base)) && group[0] !== 'order') {
      if (clash === 'prefer mine') continue
      return null
    }
    for (const name of group) result[name] = (theirs as unknown as Record<string, unknown>)[name]
  }
  return result as unknown as T
}
