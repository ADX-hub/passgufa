import { useCallback, useEffect, useRef, useState } from 'react'
import type { Unlocked } from './account/account.ts'
import { api } from './account/api.ts'
import { watchForAutoLock } from './account/autoLock.ts'
import { GearIcon, Toast } from './ui/parts.tsx'
import { Recover } from './ui/Recover.tsx'
import { RecoveryKey } from './ui/RecoveryKey.tsx'
import { ChangePassword, NewRecoveryKey, Settings, Unconfirmed } from './ui/Settings.tsx'
import { SignIn } from './ui/SignIn.tsx'

type LockedState = { unlocked: null; screen: 'sign-in' | 'recover' }
type UnlockedState = {
  unlocked: Unlocked
  screen: 'home' | 'settings' | 'change-password' | 'new-recovery-key' | 'unconfirmed' | { recoveryKey: string }
}

/** Everything secret lives in this one value, so locking drops all of it at once. */
type State = LockedState | UnlockedState

const LOCKED: LockedState = { unlocked: null, screen: 'sign-in' }

export default function App() {
  const [state, setState] = useState<State>(LOCKED)
  const [identifier, setIdentifier] = useState('')
  const [toast, setToast] = useState('')
  const toastTimer = useRef(0)

  const say = useCallback((text: string) => {
    clearTimeout(toastTimer.current)
    setToast(text)
    toastTimer.current = window.setTimeout(() => setToast(''), 1800)
  }, [])

  const lock = useCallback(() => {
    setState(LOCKED)
    setToast('')
    // The keys are already gone. If this fails, the session still ends within 12 hours.
    api.logout().catch(() => {})
  }, [])

  const isUnlocked = state.unlocked !== null
  useEffect(() => (isUnlocked ? watchForAutoLock(lock) : undefined), [isUnlocked, lock])

  /** Changes screen only while unlocked, so slow work cannot undo a lock. */
  const show = (screen: UnlockedState['screen'], unlocked?: Unlocked) =>
    setState((now) => (now.unlocked === null ? now : { unlocked: unlocked ?? now.unlocked, screen }))

  function renderScreen() {
    if (state.unlocked === null) {
      const open = (unlocked: Unlocked, screen: UnlockedState['screen']) => setState({ unlocked, screen })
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
        return (
          <div className="screen home">
            <div className="top-bar">
              <h1>My passwords</h1>
              <div className="pills">
                <button className="pill icon" aria-label="Settings" onClick={() => show('settings')}>
                  <GearIcon />
                </button>
                <button className="pill" onClick={lock}>
                  Lock
                </button>
              </div>
            </div>
            <p>Your vault is unlocked. Sections, apps and accounts arrive in stage 4.</p>
          </div>
        )
    }
  }

  return (
    <main>
      {renderScreen()}
      <Toast>{toast}</Toast>
    </main>
  )
}
