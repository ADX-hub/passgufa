import { generateVaultKey } from '../crypto/vault.ts'
import { findBrandIcon, TILE_COLORS } from '../vault/icons.ts'
import type { Field, PlainField } from '../vault/model.ts'
import { createVault, type Vault } from '../vault/store.ts'
import type { TransferItem } from '../vault/transfer.ts'
import { createMemoryServer } from './memoryServer.ts'

// The demo is the real vault code with a made-up key and no server. Nothing in
// this folder may use the network or the account code; a test checks that.

type SampleField = [PlainField['type'], string] | ['custom', label: string, value: string]
type Sample = Record<string, Record<string, Record<string, SampleField[]>>>

/** Obviously made up: reserved example addresses, and passwords that say so. */
const SAMPLE: Sample = {
  'Social media': {
    Instagram: {
      Personal: [
        ['username', 'demo.person'],
        ['email', 'demo.person@example.com'],
        ['password', 'Not-A-Real-Pass-1'],
      ],
      'Pretend bakery': [
        ['username', 'pretend.bakery'],
        ['email', 'bakery@example.com'],
        ['password', 'Not-A-Real-Pass-2'],
        ['notes', 'A made-up shop. Shows that one app can hold several accounts.'],
      ],
    },
    Reddit: {
      'Demo account': [
        ['username', 'not_a_real_user'],
        ['password', 'Not-A-Real-Pass-3'],
      ],
    },
  },
  Work: {
    GitHub: {
      'Demo developer': [
        ['email', 'developer@example.com'],
        ['password', 'Not-A-Real-Pass-4'],
        ['website', 'https://example.com'],
        ['custom', 'Made-up backup code', '0000-1111'],
      ],
    },
    'Example Mail': {
      Office: [
        ['email', 'office@example.com'],
        ['phone', '+1 202 555 0123'],
        ['password', 'Not-A-Real-Pass-5'],
      ],
    },
  },
  'Fun and shopping': {
    Spotify: {
      Family: [
        ['email', 'family@example.com'],
        ['password', 'Not-A-Real-Pass-6'],
      ],
    },
    'Sample Shop': {
      'Demo customer': [
        ['email', 'customer@example.com'],
        ['password', 'Not-A-Real-Pass-7'],
        ['notes', 'Nothing here is real. Change or delete anything you like.'],
      ],
    },
  },
}

const newId = () => crypto.randomUUID() as string

function toField([type, ...rest]: SampleField): Field {
  if (type === 'custom') return { id: newId(), type, label: rest[0], value: rest[1]! }
  return { id: newId(), type, value: rest[0] }
}

export function sampleItems(): TransferItem[] {
  const items: TransferItem[] = []
  let color = 0
  for (const [order, [name, apps]] of Object.entries(SAMPLE).entries()) {
    const sectionId = newId()
    items.push({ id: sectionId, value: { kind: 'section', name, order, pictureId: null } })
    for (const [order, [name, accounts]] of Object.entries(apps).entries()) {
      const appId = newId()
      const look = { pictureId: null, icon: findBrandIcon(name), color: TILE_COLORS[color++ % TILE_COLORS.length] }
      items.push({ id: appId, value: { kind: 'app', sectionId, name, order, ...look } })
      for (const [order, [name, fields]] of Object.entries(accounts).entries()) {
        items.push({ id: newId(), value: { kind: 'account', appId, name, order, fields: fields.map(toField) } })
      }
    }
  }
  return items
}

/** A new sample vault each time, so nothing is left from the last one. */
export async function createDemo(): Promise<Vault> {
  const vault = createVault(newId(), await generateVaultKey(), createMemoryServer())
  await vault.load()
  await vault.add(sampleItems())
  return vault
}
