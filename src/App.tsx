import { useCallback, useEffect, useRef, useState } from 'react'
import type { Unlocked } from './account/account.ts'
import { api } from './account/api.ts'
import { watchForAutoLock } from './account/autoLock.ts'
import { createDemo } from './demo/demo.ts'
import { LAYERS, useBackButton } from './ui/backButton.ts'
import { hasUnsaved } from './ui/unsaved.ts'
import { VaultApp } from './ui/vault/VaultApp.tsx'
import { forgetPictures } from './vault/pictures.ts'
import { createVault, type Vault } from './vault/store.ts'
import { LockWarning, Toast, type ToastContent } from './ui/parts.tsx'
import { Recover } from './ui/Recover.tsx'
import { RecoveryKey } from './ui/RecoveryKey.tsx'
import { updateNow, useOnline, useUpdateAvailable } from './ui/appUpdate.ts'
import { DeleteAccount } from './ui/DeleteAccount.tsx'
import { ChangePassword, NewRecoveryKey, Settings, Unconfirmed, type SettingsPage } from './ui/Settings.tsx'
import { SignIn } from './ui/SignIn.tsx'
import { Export, Import } from './ui/Transfer.tsx'
import { useKeyboardStart, useWide } from './ui/useWide.ts'

type LockedState = { unlocked: null; screen: 'sign-in' | 'recover' }
/** Has no account in it, so nothing here can be sent to the server. */
type DemoState = { unlocked: null; screen: 'demo'; vault: Vault }
type UnlockedState = {
  unlocked: Unlocked
  vault: Vault
  screen: 'home' | 'settings' | SettingsPage | 'unconfirmed' | { recoveryKey: string }
}

/** Everything secret lives in this one value, so locking drops all of it at once. */
type State = LockedState | DemoState | UnlockedState

const LOCKED: LockedState = { unlocked: null, screen: 'sign-in' }

/** Always on screen in the demo. The Back button leaves too, from its first screen. */
function DemoBanner({ onLeave }: { onLeave: () => void }) {
  useBackButton(onLeave, LAYERS.demo)
  return (
    <div>
      <p>
        <strong className="demo-label">Demo</strong> Made-up data, never saved or sent. It resets when you leave or
        reload.
      </p>
      <button className="pill" onClick={onLeave}>
        Leave demo
      </button>
    </div>
  )
}

export default function App() {
  const [state, setState] = useState<State>(LOCKED)
  const [identifier, setIdentifier] = useState('')
  const [toast, setToast] = useState<ToastContent | null>(null)
  const [warning, setWarning] = useState<number | null>(null)
  const toastTimer = useRef(0)
  const openVault = useRef<Vault | null>(null)
  const wide = useWide()
  const online = useOnline()
  const updateAvailable = useUpdateAvailable()

  const say = useCallback((text: string, options: { undo?: () => void; ms?: number } = {}) => {
    const { undo } = options
    clearTimeout(toastTimer.current)
    const close = () => setToast(null)
    setToast({
      text,
      undo: undo && (() => {
        clearTimeout(toastTimer.current)
        close()
        undo()
      }),
    })
    toastTimer.current = window.setTimeout(close, options.ms ?? (undo ? 6000 : 1800))
  }, [])

  /** Takes away an Undo that no longer has anything to undo. */
  const hush = useCallback(() => {
    clearTimeout(toastTimer.current)
    setToast(null)
  }, [])

  /** Drops the vault and everything decrypted, and returns to the sign-in screen. */
  const close = useCallback(() => {
    openVault.current?.close()
    openVault.current = null
    forgetPictures()
    setState(LOCKED)
    hush()
    setWarning(null)
  }, [hush])

  const lock = useCallback(() => {
    close()
    // The keys are already gone. If this fails, the session still ends within 12 hours.
    api.logout().catch(() => {})
  }, [close])

  const inDemo = state.screen === 'demo'
  async function openDemo() {
    const vault = await createDemo()
    // Signing in may have finished meanwhile.
    if (openVault.current) return vault.close()
    openVault.current = vault
    hush()
    setState({ unlocked: null, screen: 'demo', vault })
  }

  const isUnlocked = state.unlocked !== null
  useEffect(
    () => (isUnlocked ? watchForAutoLock(lock, hasUnsaved, setWarning) : undefined),
    [isUnlocked, lock],
  )

  useEffect(() => {
    // The browser then asks before closing or reloading the page.
    const onLeave = (event: BeforeUnloadEvent) => {
      if (hasUnsaved() && !inDemo) event.preventDefault()
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [inDemo])

  /** Changes screen only while unlocked, so slow work cannot undo a lock. */
  const show = (screen: UnlockedState['screen'], unlocked?: Unlocked) =>
    setState((now) => (now.unlocked === null ? now : { ...now, unlocked: unlocked ?? now.unlocked, screen }))

  function renderScreen() {
    if (state.screen === 'demo') return null
    if (state.unlocked === null) {
      const open = (unlocked: Unlocked, screen: UnlockedState['screen']) => {
        const { userId, vaultKey } = unlocked
        const vault = createVault(userId, vaultKey, {
          page: (after) => api.vaultPage(userId, after),
          change: (changes) => api.changeVault(userId, changes),
        })
        openVault.current?.close()
        openVault.current = vault
        setState({ unlocked, vault, screen })
      }
      const shared = { identifier, onIdentifier: setIdentifier }
      return state.screen === 'recover' ? (
        <Recover
          {...shared}
          onRecovered={(unlocked, recoveryKey) => open(unlocked, { recoveryKey })}
          onBack={() => setState(LOCKED)}
        />
      ) : (
        <SignIn
          {...shared}
          onSignedIn={(unlocked, confirmed) => open(unlocked, confirmed ? 'home' : 'unconfirmed')}
          onSignedUp={(unlocked, recoveryKey) => open(unlocked, { recoveryKey })}
          onForgot={() => setState({ unlocked: null, screen: 'recover' })}
          onDemo={() => void openDemo()}
        />
      )
    }

    const { unlocked, screen } = state
    if (typeof screen === 'object') {
      return (
        <RecoveryKey
          userId={unlocked.userId}
          recoveryKey={screen.recoveryKey}
          onToast={say}
          onDone={() => show('home')}
        />
      )
    }
    switch (screen) {
      case 'settings':
        return (
          <Settings
            onBack={() => show('home')}
            onOpen={show}
          />
        )
      case 'change-password':
        return (
          <ChangePassword
            unlocked={unlocked}
            identifier={identifier}
            onChanged={(changed) => {
              show('settings', changed)
              say('Password changed')
            }}
            onBack={() => show('settings')}
          />
        )
      case 'new-recovery-key':
        return (
          <NewRecoveryKey
            unlocked={unlocked}
            onReplaced={(recoveryKey) => show({ recoveryKey })}
            onBack={() => show('settings')}
          />
        )
      case 'export':
        return <Export unlocked={unlocked} vault={state.vault} identifier={identifier} onBack={() => show('settings')} />
      case 'import':
        return (
          <Import
            vault={state.vault}
            onBack={() => show('settings')}
            onDone={(summary) => {
              show('home')
              say(summary, { ms: 5000 })
            }}
          />
        )
      case 'delete-account':
        return (
          <DeleteAccount
            unlocked={unlocked}
            onBack={() => show('settings')}
            onExport={() => show('export')}
            onDeleted={() => {
              lock()
              setIdentifier('')
              say('Your account was deleted', { ms: 5000 })
            }}
          />
        )
      case 'unconfirmed':
        return (
          <Unconfirmed
            userId={unlocked.userId}
            onMakeNew={() => show('new-recovery-key')}
            onDone={() => show('home')}
          />
        )
      case 'home':
        return null
    }
  }

  const { screen } = state
  /** The menu stays away while a recovery key is shown or asked about. */
  const menu = wide && 'vault' in state && typeof screen === 'string' && screen !== 'unconfirmed'
  const start = useKeyboardStart(`${isUnlocked} ${typeof screen === 'string' ? screen : 'recovery-key'}`)

  function update() {
    if (!inDemo && hasUnsaved()) return say('Save your changes first, then update.', { ms: 4000 })
    if (inDemo) {
      close()
      // Once the demo is off the screen, as unsaved typing would stop the update.
      return void setTimeout(updateNow)
    }
    if (isUnlocked) lock()
    updateNow()
  }

  return (
    <main className={menu ? 'wide' : undefined}>
      {(!online || updateAvailable || inDemo) && (
        <div className="banner" role="status">
          {inDemo && <DemoBanner onLeave={close} />}
          {/* The demo needs no connection. */}
          {!online && !inDemo && <p>You're offline. You can't sign in or save until you're connected again.</p>}
          {updateAvailable && (
            <div>
              <p>
                <strong>Update available.</strong> {isUnlocked && "You'll need to sign in again."}
              </p>
              <button className="pill" onClick={update}>
                Update
              </button>
            </div>
          )}
        </div>
      )}
      {'vault' in state && (
        // Stays while in Settings, so an undo still works there and a failed one is shown.
        <VaultApp
          vault={state.vault}
          hidden={state.screen !== 'home' && !inDemo}
          menu={menu}
          onShow={() => show('home')}
          say={say}
          hush={hush}
          onSettings={inDemo ? undefined : () => show('settings')}
          onLock={inDemo ? undefined : lock}
        />
      )}
      {/* After the menu, so that the keyboard reaches both in the order they are seen. */}
      <div ref={start} id="settings" className="content" tabIndex={-1}>
        {renderScreen()}
      </div>
      <Toast toast={toast} />
      {warning !== null && <LockWarning seconds={warning} />}
    </main>
  )
}
