import { useId, useState, type ReactNode } from 'react'
import { brandIcon, initials, inkFor } from '../../vault/icons.ts'
import type { App, Picture, Section } from '../../vault/model.ts'
import { pictureAddress } from '../../vault/pictures.ts'
import { LAYERS, useBackButton } from '../backButton.ts'
import { useUnsaved } from '../unsaved.ts'
import { useVault } from './context.ts'
import { moved } from './lists.ts'
import { SaveProblem } from './SaveProblem.tsx'
import { LeaveOrderSheet } from './sheets.tsx'
import { useSaver } from './useSaver.ts'

export function Back({ children, onClick, disabled }: { children: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="back" onClick={onClick} disabled={disabled}>
      ‹ {children}
    </button>
  )
}

export function BottomBar({ children }: { children: ReactNode }) {
  return <div className="bottom-bar">{children}</div>
}

/** The uploaded picture of a section or app, if it has one that opens. */
function usePicture(item: Section | App): string | null {
  const { state } = useVault()
  const value = item.pictureId === null ? undefined : state.entries.get(item.pictureId)?.value
  return value?.kind === 'picture' ? pictureAddress(value as Picture) : null
}

export function SectionPicture({ section, size }: { section: Section; size: number }) {
  const address = usePicture(section)
  return address && <img className={`tile tile-${size}`} src={address} alt="" />
}

/** An app's picture, or its brand icon, or its first two letters. */
export function AppTile({ app, size, named }: { app: App; size: 40 | 52 | 72; named?: boolean }) {
  const address = usePicture(app)
  const className = `tile tile-${size}`
  if (address) return <img className={className} src={address} alt={named ? app.name : ''} />
  const label = named ? { role: 'img', 'aria-label': app.name } : { 'aria-hidden': true }
  const icon = brandIcon(app.icon)
  if (!icon) {
    return (
      <span className={className} style={{ background: app.color, color: inkFor(app.color) }} {...label}>
        {initials(app.name)}
      </span>
    )
  }
  return (
    <span className={className} style={{ background: icon.color, color: inkFor(icon.color) }} {...label}>
      <svg viewBox={icon.box} aria-hidden="true">
        <path d={icon.path} fill="currentColor" />
      </svg>
    </span>
  )
}

// ---------- Changing the order of a list ----------

export function MoveButton({ way, label, ...rest }: { way: 'up' | 'down'; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="icon-button" aria-label={`Move ${label} ${way}`} {...rest}>
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <path
          d={way === 'up' ? 'M9 15V3M4 8l5-5 5 5' : 'M9 3v12M4 10l5 5 5-5'}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  )
}

interface OrderListProps {
  items: { id: string; name: string; tile?: ReactNode }[]
  onClose: () => void
}

/** Closes on Back too, but asks first if the new order is not saved. */
export function OrderList({ items, onClose }: OrderListProps) {
  const { vault } = useVault()
  const saver = useSaver()
  const [order, setOrder] = useState(() => items.map((item) => item.id))
  // The list may have changed on another device, so follow what exists now.
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
  const shown = items.toSorted((a, b) => place(a.id) - place(b.id))
  const dirty = shown.some((item, index) => item.id !== items[index].id)
  useUnsaved(dirty)
  const hint = useId()
  const [asking, setAsking] = useState(false)
  useBackButton(() => {
    if (saver.busy) return
    if (dirty) setAsking(true)
    else onClose()
  }, LAYERS.order)

  async function done() {
    const saved = await saver.run(
      () => vault.reorder(shown.map((item) => item.id)),
      'This list changed on another device. Check the order, then tap Done again.',
    )
    if (saved) onClose()
    return saved
  }

  const problem = saver.problem && { ...saver.problem, retry: saver.problem.retry && done }
  return (
    <>
      <SaveProblem problem={problem} busy={saver.busy} onDiscard={saver.clear} />
      <p id={hint}>Use the arrows to change the order.</p>
      <ul className="list order-list" aria-describedby={hint}>
        {shown.map((item, index) => (
          <li key={item.id}>
            {item.tile}
            <strong>{item.name}</strong>
            <MoveButton
              way="up"
              label={item.name}
              disabled={saver.busy || index === 0}
              onClick={() => setOrder(moved(shown, index, -1).map(({ id }) => id))}
            />
            <MoveButton
              way="down"
              label={item.name}
              disabled={saver.busy || index === shown.length - 1}
              onClick={() => setOrder(moved(shown, index, 1).map(({ id }) => id))}
            />
          </li>
        ))}
      </ul>
      <button className="link quiet-link" disabled={saver.busy} onClick={onClose}>
        Cancel
      </button>
      <BottomBar>
        <button className="primary" disabled={saver.busy} onClick={() => void done()}>
          {saver.busy ? 'Saving…' : 'Done'}
        </button>
      </BottomBar>
      {asking && <LeaveOrderSheet onDiscard={onClose} onStay={() => setAsking(false)} />}
    </>
  )
}
