import { DecryptionError } from '../crypto/vault.ts'
import { TooLargeError } from '../vault/store.ts'
import { UserError } from '../vault/userError.ts'
import { RequestError } from './requestError.ts'

export const BAD_IDENTIFIER =
  'Usernames have 3 to 32 letters, numbers, dots, dashes or underscores. Phone numbers from outside India need + and the country code.'

/** Turns any error into plain words. Never repeats the error's own text. */
export function explain(error: unknown, wrongDetails = 'Something went wrong. Please try again.'): string {
  if (error instanceof TooLargeError) {
    return "This is too big to save. Shorten the notes or remove a field, then try again. What you typed is still here."
  }
  if (error instanceof UserError) return error.message
  if (error instanceof DecryptionError) return wrongDetails
  if (!(error instanceof RequestError)) return 'Something went wrong. Please try again.'
  switch (error.code) {
    case 'wrong_details':
      return wrongDetails
    case 'too_many_tries': {
      const minutes = Math.max(1, Math.ceil(error.retryAfterSeconds / 60))
      return `Too many tries. Please wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} and try again.`
    }
    case 'identifier_taken':
      return 'That username or phone number is already in use.'
    case 'sign_ups_closed':
      return 'Sign-ups are closed.'
    case 'conflict':
      return 'Your account was just changed somewhere else. Lock the app and sign in again.'
    case 'signed_out':
      return "You've been signed out, so this isn't saved. Copy anything you still need, then lock the app and sign in again."
    case 'vault_full':
      return 'Your vault is full. Delete something you no longer need, then try again.'
    case 'offline':
      return "Can't connect. Check your internet and try again."
    default:
      return 'Something went wrong. Please try again.'
  }
}
