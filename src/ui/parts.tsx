import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { LAYERS, useBackButton } from './backButton.ts'

interface FieldProps {
  label: string
  name: string
  type?: 'text' | 'password'
  hint?: string
  defaultValue?: string
}

/** Uncontrolled on purpose: what is typed never enters React's state. */
export function Field({ label, name, type = 'text', hint, defaultValue }: FieldProps) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name}
        type={type}
        defaultValue={defaultValue}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <span className="hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
    </div>
  )
}

export function ErrorText({ children }: { children: string }) {
  return children ? (
    <p role="alert" className="error">
      {children}
    </p>
  ) : null
}

export function Logo() {
  return (
    <svg width="52" height="52" viewBox="0 0 52 52" aria-hidden="true">
      <rect width="52" height="52" rx="15" fill="#0B5D4A" />
      <circle cx="26" cy="22" r="6" fill="none" stroke="#fff" strokeWidth="3" />
      <path d="M26 28v11M26 34h6" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none" />
    </svg>
  )
}

export function GearIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="6.5" />
      <circle cx="12" cy="12" r="2.5" />
      <path
        d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** The panel that slides over the bottom of the screen. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useBackButton(onClose, LAYERS.sheet)
  // A layout effect closes it while it is still on the page, and only then does
  // the browser put the keyboard back on the button that opened it.
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="sheet"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="sheet-body">
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </dialog>
  )
}

export interface ToastContent {
  text: string
  undo?: () => void
}

export function Toast({ toast }: { toast: ToastContent | null }) {
  return (
    <div role="status" className={toast ? 'toast' : 'toast-empty'}>
      <span>{toast?.text}</span>
      {toast?.undo && <button onClick={toast.undo}>Undo</button>}
    </div>
  )
}

/** Sits above everything, including open sheets, but never blocks anything. */
export function LockWarning({ seconds }: { seconds: number }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => box.current?.showPopover(), [])
  return (
    <div ref={box} popover="manual" role="alert" className="lock-warning">
      <strong>
        Locking in {seconds} {seconds === 1 ? 'second' : 'seconds'}
      </strong>
      <span>You have changes that aren't saved. Tap anywhere to stay, then save them.</span>
    </div>
  )
}
