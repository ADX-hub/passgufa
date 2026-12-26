import { useState } from 'react'
import type { Section } from '../../vault/model.ts'
import type { Entry, SectionNode } from '../../vault/tree.ts'
import { useLeaveGuard, useVault, type Place } from './context.ts'
import { LAYERS, useBackButton } from '../backButton.ts'
import { hasUnsaved } from '../unsaved.ts'
import { countAccounts } from './lists.ts'
import { AppTile, Back, BottomBar, OrderList, SectionPicture } from './pieces.tsx'
import { LeaveOrderSheet, NewItemSheet } from './sheets.tsx'
import { useNameEditor, usePictureEditor } from './useNamedItem.tsx'

const HOME: Place = { screen: 'home' }

export function SectionScreen({ node }: { node: SectionNode }) {
  const { go, remove, previous, depth } = useVault()
  const { entry, apps } = node
  const section: Section = entry.value
  const here: Place = { screen: 'section', id: entry.id }
  const [mode, setMode] = useState<'order' | 'new' | null>(null)
  const onMoved = (saved: Entry | 'gone') => go(saved === 'gone' ? HOME : { screen: 'section', id: saved.id })
  const name = useNameEditor(entry, (value, text) => ({ ...value, name: text }), onMoved)
  const picture = usePictureEditor(
    entry,
    { add: 'Add section picture', change: 'Change section picture', input: 'Section picture' },
    onMoved,
  )
  const [leavingOrder, setLeavingOrder] = useState<(() => void) | null>(null)
  /** Stays here if a changed name or picture could not be saved. */
  const leave = async (action: () => void) => {
    if ((await name.flush()) && (await picture.settle())) action()
  }
  useBackButton(() => void leave(() => go(previous)), LAYERS.screen, depth)
  const tryLeave = (action: () => void) =>
    mode === 'order' && hasUnsaved('edit') ? setLeavingOrder(() => action) : void leave(action)
  useLeaveGuard(tryLeave)

  return (
    <div className="screen page with-bar">
      <Back onClick={() => tryLeave(() => go(HOME))}>All sections</Back>
      <div className="section-heading">
        <SectionPicture section={section} size={56} />
        <input
          className="name-input"
          aria-label="Section name"
          autoComplete="off"
          value={name.value}
          onChange={(event) => name.change(event.target.value)}
          onBlur={() => void name.flush()}
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        />
      </div>
      {name.problem}
      {mode === 'order' ? (
        <OrderList
          items={apps.map((app) => ({
            id: app.entry.id,
            name: app.entry.value.name,
            tile: <AppTile app={app.entry.value} size={40} />,
          }))}
          onClose={() => setMode(null)}
        />
      ) : (
        <>
          {picture.buttons}
          {apps.length > 0 ? (
            <div className="app-grid">
              {apps.map((app) => (
                <button key={app.entry.id} onClick={() => void leave(() => go({ screen: 'app', id: app.entry.id }))}>
                  <AppTile app={app.entry.value} size={52} />
                  <span>
                    <strong>{app.entry.value.name}</strong>
                    <span>{countAccounts(app.accounts.length)}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p>Nothing here yet. Add the first app or website for this section.</p>
          )}
          {apps.length > 1 && (
            <button className="link small" onClick={() => void leave(() => setMode('order'))}>
              Edit order
            </button>
          )}
          <button
            className="link small danger"
            onClick={() => void leave(() => void remove(entry.id, 'Section', HOME, here))}
          >
            Delete section
          </button>
          <BottomBar>
            <button className="primary" onClick={() => void leave(() => setMode('new'))}>
              Add app
            </button>
          </BottomBar>
        </>
      )}
      {leavingOrder && <LeaveOrderSheet onDiscard={leavingOrder} onStay={() => setLeavingOrder(null)} />}
      {mode === 'new' && <NewItemSheet sectionId={entry.id} onClose={() => setMode(null)} />}
    </div>
  )
}
