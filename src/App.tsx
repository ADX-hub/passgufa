import { useCallback, useEffect, useRef, useState } from 'react'
import type { Unlocked } from './account/account.ts'
import { api } from './account/api.ts'
import { watchForAutoLock } from './account/autoLock.ts'
import { hasUnsaved } from './ui/unsaved.ts'
import { VaultApp } from './ui/vault/VaultApp.tsx'
import { forgetPictures } from './vault/pictures.ts'
import { createVault, type Vault } from './vault/store.ts'
import { LockWarning, Toast, type ToastContent } from './ui/parts.tsx'
import { Recover } from './ui/Recover.tsx'
import { RecoveryKey } from './ui/RecoveryKey.tsx'
import { ChangePassword, NewRecoveryKey, Settings, Unconfirmed } from './ui/Settings.tsx'
import { SignIn } from './ui/SignIn.tsx'

type LockedState = { unlocked: null; screen: 'sign-in' | 'recover' }
type UnlockedState = {
  unlocked: Unlocked
  vault: Vault
  screen: 'home' | 'settings' | 'change-password' | 'new-recovery-key' | 'unconfirmed' | { recoveryKey: string }
}

/** Everything secret lives in this one value, so locking drops all of it at once. */
type State = LockedState | UnlockedState

const LOCKED: LockedState = { unlocked: null, screen: 'sign-in' }

export default function App() {
  const [state, setState] = useState<State>(LOCKED)
  const [identifier, setIdentifier] = useState('')
  const [toast, setToast] = useState<ToastContent | null>(null)
  const [warning, setWarning] = useState<number | null>(null)
  const toastTimer = useRef(0)
  const openVault = useRef<Vault | null>(null)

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

  const lock = useCallback(() => {
    openVault.current?.close()
    openVault.current = null
    forgetPictures()
    setState(LOCKED)
    hush()
    setWarning(null)
    // The keys are already gone. If this fails, the session still ends within 12 hours.
    api.logout().catch(() => {})
  }, [hush])

  const isUnlocked = state.unlocked !== null
  useEffect(
    () => (isUnlocked ? watchForAutoLock(lock, hasUnsaved, setWarning) : undefined),
    [isUnlocked, lock],
  )

  useEffect(() => {
    // The browser then asks before closing or reloading the page.
    const onLeave = (event: BeforeUnloadEvent) => {
      if (hasUnsaved()) event.preventDefault()
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [])

  /** Changes screen only while unlocked, so slow work cannot undo a lock. */
  const show = (screen: UnlockedState['screen'], unlocked?: Unlocked) =>
    setState((now) => (now.unlocked === null ? now : { ...now, unlocked: unlocked ?? now.unlocked, screen }))

  function renderScreen() {
    if (state.unlocked === null) {
      const open = (unlocked: Unlocked, screen: UnlockedState['screen']) => {
        const { userId, vaultKey } = unlocked
        const vault = createVault(userId, vaultKey, {
          page: (after) => api.vaultPage(userId, after),
          change: (changes) => api.changeVault(userId, changes),
        })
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
            onPassword={() => show('change-password')}
            onRecoveryKey={() => show('new-recovery-key')}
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

  return (
    <main>
      {renderScreen()}
      {state.unlocked && (
        // Stays while in Settings, so an undo still works there and a failed one is shown.
        <VaultApp
          vault={state.vault}
          hidden={state.screen !== 'home'}
          say={say}
          hush={hush}
          onSettings={() => show('settings')}
          onLock={lock}
        />
      )}
      <Toast toast={toast} />
      {warning !== null && <LockWarning seconds={warning} />}
    </main>
  )
}
