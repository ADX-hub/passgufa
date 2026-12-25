import { BRAND_ICONS, type BrandIcon } from './brandIcons.ts'

export const TILE_COLORS = ['#51459B', '#1F6B80', '#9C2F6B', '#7A4A1E', '#3F6135', '#2B5199']

const words = (name: string) =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9+&]+/)
    .filter(Boolean)

const byId = new Map(BRAND_ICONS.map((icon) => [icon.id, icon]))
const byName = new Map(BRAND_ICONS.flatMap((icon) => icon.names.map((name) => [words(name).join(''), icon] as const)))

export function brandIcon(id: string | null): BrandIcon | null {
  return id === null ? null : (byId.get(id) ?? null)
}

/** Matches "Instagram", "instagram.com" and "Instagram for work". */
export function findBrandIcon(name: string): string | null {
  const parts = words(name)
  const whole = byName.get(parts.join(''))
  if (whole) return whole.id
  // Longest first, so that "Google Drive backup" is not just "Google".
  for (let count = parts.length - 1; count > 0; count--) {
    const start = parts.slice(0, count).join('')
    // Short names such as "X" and "LG" are too easily part of something else.
    if (start.length >= 4 && byName.has(start)) return byName.get(start)!.id
  }
  return null
}

/** The letters shown when there is no picture or icon. */
export function initials(name: string): string {
  return [...name.trim()].slice(0, 2).join('')
}

/** White on dark brand colours, near-black on light ones such as yellow. */
export function inkFor(color: string): string {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const channel = parseInt(color.slice(at, at + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
  return luminance > 0.36 ? '#14211D' : '#FFFFFF'
}
