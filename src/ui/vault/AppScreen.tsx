import { useState } from 'react'
import { findBrandIcon } from '../../vault/icons.ts'
import { isSecret, type Account, type App } from '../../vault/model.ts'
import type { AppNode, Entry } from '../../vault/tree.ts'
import { useLeaveGuard, useVault, type Place } from './context.ts'
import { LAYERS, useBackButton } from '../backButton.ts'
import { hasUnsaved } from '../unsaved.ts'
import { AppTile, Back, BottomBar, OrderList } from './pieces.tsx'
import { LeaveOrderSheet } from './sheets.tsx'
import { useNameEditor, usePictureEditor } from './useNamedItem.tsx'

/**
 * A short reminder of which account this is. Leaves out passwords, notes and
 * custom fields, which may be secret, such as a PIN.
 */
function hintFor(account: Account): string {
  const field = account.fields.find((one) => !isSecret(one) && one.type !== 'notes' && one.value)
  return field?.value ?? (account.fields.length > 0 ? 'Saved details' : 'No details yet')
}

export function AppScreen({ node, sectionName }: { node: AppNode; sectionName: string }) {
  const { go, remove, previous, depth } = useVault()
  const { entry, accounts } = node
  const app: App = entry.value
  const here: Place = { screen: 'app', id: entry.id }
  const back: Place = { screen: 'section', id: app.sectionId }
  const [ordering, setOrdering] = useState(false)
  const onMoved = (saved: Entry | 'gone') => go(saved === 'gone' ? back : { screen: 'app', id: saved.id })
  const name = useNameEditor(
    entry,
    (value, text) => ({ ...(value as App), name: text, icon: findBrandIcon(text) }),
    onMoved,
  )
  const picture = usePictureEditor(
    entry,
    { add: 'Change picture', change: 'Change picture', input: 'App picture' },
    onMoved,
  )
  const [leavingOrder, setLeavingOrder] = useState<(() => void) | null>(null)
  /** Stays here if a changed name or picture could not be saved. */
  const leave = async (action: () => void) => {
    if ((await name.flush()) && (await picture.settle())) action()
  }
  useBackButton(() => void leave(() => go(previous)), LAYERS.screen, depth)
  const tryLeave = (action: () => void) =>
    ordering && hasUnsaved('edit') ? setLeavingOrder(() => action) : void leave(action)
  useLeaveGuard(tryLeave)

  return (
    <div className="screen page with-bar">
      <Back onClick={() => tryLeave(() => go(back))}>{sectionName}</Back>
      <div className="app-heading">
        <AppTile app={app} size={72} />
        <div>
          <input
            className="name-input"
            aria-label="App name"
            autoComplete="off"
            value={name.value}
            onChange={(event) => name.change(event.target.value)}
            onBlur={() => void name.flush()}
            onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          />
          {picture.buttons}
        </div>
      </div>
      {name.problem}
      {ordering ? (
        <OrderList
          items={accounts.map((account) => ({ id: account.id, name: account.value.name }))}
          onClose={() => setOrdering(false)}
        />
      ) : (
        <>
          {accounts.length > 0 ? (
            <div className="list">
              {accounts.map((account) => (
                <button
                  key={account.id}
                  className="row"
                  onClick={() => void leave(() => go({ screen: 'account', id: account.id, appId: entry.id }))}
                >
                  <strong>{account.value.name}</strong>
                  <span>{hintFor(account.value)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p>No accounts yet. You can add as many as you like.</p>
          )}
          {accounts.length > 1 && (
            <button className="link small" onClick={() => void leave(() => setOrdering(true))}>
              Edit order
            </button>
          )}
          <button className="link small danger" onClick={() => void leave(() => void remove(entry.id, 'App', back, here))}>
            Delete app
          </button>
          <BottomBar>
            <button
              className="primary"
              onClick={() =>
                void leave(() => go({ screen: 'account', id: crypto.randomUUID(), appId: entry.id, isNew: true }))
              }
            >
              Add account
            </button>
          </BottomBar>
        </>
      )}
      {leavingOrder && <LeaveOrderSheet onDiscard={leavingOrder} onStay={() => setLeavingOrder(null)} />}
    </div>
  )
}
