import { useState } from 'react'
import { search } from '../../vault/tree.ts'
import { GearIcon } from '../parts.tsx'
import { hasUnsaved } from '../unsaved.ts'
import { useVault } from './context.ts'
import { countAccounts } from './lists.ts'
import { AppTile, BottomBar, OrderList, SectionPicture } from './pieces.tsx'
import { LeaveOrderSheet, LeaveUndoSheet, NewItemSheet } from './sheets.tsx'
import { SaveProblem } from './SaveProblem.tsx'
import { useSaver } from './useSaver.ts'

interface Props {
  query: string
  onQuery: (query: string) => void
  onSettings: () => void
  onLock: () => void
}

/** Things the user must know about, because they are not in the lists below. */
function Notices() {
  const { vault, state, tree } = useVault()
  const saver = useSaver()
  const lost = tree.lostApps.length + tree.lostAccounts.length
  const unreadable = [...state.unreadable]
  return (
    <>
      {unreadable.length > 0 && (
        <div className="notice" role="alert">
          <strong>
            {unreadable.length === 1 ? "1 item couldn't be opened" : `${unreadable.length} items couldn't be opened`}
          </strong>
          <p>
            It may be damaged, or saved by a newer version of this app. It's still stored exactly as it was. Nothing was
            changed or deleted.
          </p>
          <details>
            <summary>Show which</summary>
            <ul>
              {unreadable.map(([id, { revision }]) => (
                <li key={id}>
                  Item {id.slice(0, 8)}, saved {revision} {revision === 1 ? 'time' : 'times'}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
      {lost > 0 && (
        <div className="notice" role="alert">
          <strong>{lost === 1 ? '1 item lost its place' : `${lost} items lost their place`}</strong>
          <p>The section or app they were in was deleted on another device, or can't be opened.</p>
          <ul>
            {tree.lostApps.map(({ entry, accounts }) => (
              <li key={entry.id}>
                {entry.value.name}, {countAccounts(accounts.length)}
              </li>
            ))}
            {tree.lostAccounts.map((entry) => (
              <li key={entry.id}>{entry.value.name}</li>
            ))}
          </ul>
          <button
            className="text-button"
            disabled={saver.busy}
            onClick={() => void saver.run(vault.gatherLost, 'Something changed on another device. Please try again.')}
          >
            Put them in a new section
          </button>
          <SaveProblem problem={saver.problem} busy={saver.busy} onDiscard={saver.clear} />
        </div>
      )}
    </>
  )
}

export function HomeScreen({ query, onQuery, onSettings, onLock }: Props) {
  const { tree, go } = useVault()
  const [mode, setMode] = useState<'order' | 'new' | null>(null)
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const results = search(tree, query)
  const searching = query.trim() !== ''

  const leave = (action: () => void) => (hasUnsaved('edit') ? setLeaving(() => action) : action())
  const lock = () => (hasUnsaved('undo') ? setLeaving(() => onLock) : leave(onLock))

  return (
    <div className="screen home">
      <div className="top-bar">
        <h1>My passwords</h1>
        <div className="pills">
          <button className="pill icon" aria-label="Settings" onClick={() => leave(onSettings)}>
            <GearIcon />
          </button>
          <button className="pill" onClick={() => lock()}>
            Lock
          </button>
        </div>
      </div>

      {mode === 'order' ? (
        <OrderList
          items={tree.sections.map(({ entry }) => ({ id: entry.id, name: entry.value.name }))}
          onClose={() => setMode(null)}
        />
      ) : (
        <>
          <input
            type="search"
            className="search"
            aria-label="Search passwords"
            placeholder="Search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
          {searching ? (
            <div className="list">
              {results.map(({ account, app, section }) => (
                <button
                  key={account.id}
                  className="result"
                  onClick={() => go({ screen: 'account', id: account.id, appId: app.id })}
                >
                  <strong>{account.value.name}</strong>
                  <span>
                    {app.value.name} in {section.value.name}
                  </span>
                </button>
              ))}
              {results.length === 0 && <p className="none">Nothing matches that search.</p>}
            </div>
          ) : (
            <>
              <Notices />
              <div className="sections">
                {tree.sections.map(({ entry, apps }) => (
                  <button key={entry.id} className="section-card" onClick={() => go({ screen: 'section', id: entry.id })}>
                    <span className="section-title">
                      <SectionPicture section={entry.value} size={40} />
                      <strong>{entry.value.name}</strong>
                      <span>{countAccounts(apps.reduce((total, app) => total + app.accounts.length, 0))}</span>
                    </span>
                    {apps.length > 0 && (
                      <span className="tiles">
                        {apps.map((app) => (
                          <AppTile key={app.entry.id} app={app.entry.value} size={40} named />
                        ))}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              {tree.sections.length === 0 && <p>Nothing here yet. Add your first section, such as Social media.</p>}
              {tree.sections.length > 1 && (
                <button className="link small" onClick={() => setMode('order')}>
                  Edit order
                </button>
              )}
            </>
          )}
          <BottomBar>
            <button className="primary" onClick={() => setMode('new')}>
              New section
            </button>
          </BottomBar>
        </>
      )}
      {mode === 'new' && <NewItemSheet onClose={() => setMode(null)} />}
      {leaving &&
        (mode === 'order' ? (
          <LeaveOrderSheet onDiscard={leaving} onStay={() => setLeaving(null)} />
        ) : (
          <LeaveUndoSheet onDiscard={leaving} onStay={() => setLeaving(null)} />
        ))}
    </div>
  )
}
