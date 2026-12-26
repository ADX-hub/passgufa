import { Logo } from '../parts.tsx'
import type { Tree } from '../../vault/tree.ts'
import type { Place } from './context.ts'
import { countAccounts } from './lists.ts'
import { SectionPicture } from './pieces.tsx'

interface Props {
  tree: Tree
  /** The screen shown beside the menu, or null while in Settings. */
  place: Place | null
  onSkip: () => void
  onOpen: (place: Place) => void
  /** Left out in the demo, as on the home screen. */
  onSettings?: () => void
  onLock?: () => void
}

/** The section that this screen belongs to, if any. */
function sectionOf(tree: Tree, place: Place | null): string | undefined {
  if (place === null || place.screen === 'home') return undefined
  if (place.screen === 'section') return place.id
  const appId = place.screen === 'app' ? place.id : place.appId
  return tree.sections.find(({ apps }) => apps.some(({ entry }) => entry.id === appId))?.entry.id
}

/** Shown on wide screens only. */
export function SideMenu({ tree, place, onSkip, onOpen, onSettings, onLock }: Props) {
  const current = sectionOf(tree, place)
  const mark = (here: boolean) => (here ? 'page' : undefined)
  return (
    <nav className="side-menu" aria-label="Sections">
      <button className="skip" onClick={onSkip}>
        Skip to content
      </button>
      <div className="side-title">
        <Logo />
        <strong>PassGufa</strong>
      </div>
      <button className="side-item" aria-current={mark(place?.screen === 'home')} onClick={() => onOpen({ screen: 'home' })}>
        All sections
      </button>
      <ul>
        {tree.sections.map(({ entry, apps }) => (
          <li key={entry.id}>
            <button
              className="side-item"
              aria-current={mark(entry.id === current)}
              onClick={() => onOpen({ screen: 'section', id: entry.id })}
            >
              <SectionPicture section={entry.value} size={28} />
              <span className="side-name">{entry.value.name}</span>
              <span className="side-count">{countAccounts(apps.reduce((total, app) => total + app.accounts.length, 0))}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="side-end">
        {onSettings && (
          <button className="side-item" aria-current={mark(place === null)} onClick={onSettings}>
            Settings
          </button>
        )}
        {onLock && (
          <button className="side-item" onClick={onLock}>
            Lock
          </button>
        )}
      </div>
    </nav>
  )
}
