import { useState, type FormEvent } from 'react'
import { explain } from '../account/messages.ts'

/**
 * Runs a form's action once at a time and shows its problem, if any. The action
 * returns text to show, or null when it worked.
 */
export function useSubmit(action: (form: HTMLFormElement) => Promise<string | null>, wrongDetails: string) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    setBusy(true)
    setError('')
    try {
      setError((await action(form)) ?? '')
    } catch (problem) {
      setError(explain(problem, wrongDetails))
    } finally {
      setBusy(false)
    }
  }

  return { busy, error, setError, onSubmit }
}

/** Reads a field exactly as typed. Nothing is trimmed. */
export function readField(form: HTMLFormElement, name: string): string {
  return String(new FormData(form).get(name) ?? '')
}
