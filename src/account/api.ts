import type {
  ApiErrorCode,
  ChangePasswordRequest,
  DeleteAccountRequest,
  KdfSettings,
  LoginRequest,
  LoginResponse,
  NewRecoveryKeyRequest,
  RecoveryFinishRequest,
  RecoveryStartRequest,
  RecoveryStartResponse,
  SignUpRequest,
  SignUpStatus,
  VaultChange,
  VaultPage,
} from '../../shared/api.ts'
import { RequestError } from './requestError.ts'

export { RequestError }

/** Sends a POST with `body`, or a GET without one. */
async function request<T>(path: string, body?: object, userId?: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'content-type': 'application/json',
        // Lets the server notice if another tab has since signed in as someone else.
        ...(userId === undefined ? {} : { 'x-user-id': userId }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      credentials: 'same-origin',
      // Lets the lock request finish even if the page is being closed.
      keepalive: path === '/auth/logout',
    })
  } catch {
    throw new RequestError('offline')
  }
  let reply: unknown
  try {
    reply = await response.json()
  } catch {
    throw new RequestError(response.ok ? 'offline' : 'server_error')
  }
  if (!response.ok) {
    const code = (reply as { error?: ApiErrorCode } | null)?.error ?? 'server_error'
    throw new RequestError(code, Number(response.headers.get('retry-after')) || 0)
  }
  return reply as T
}

const post = request<unknown>

export const api = {
  params: (identifier: string) => request<KdfSettings>('/auth/params', { identifier }),
  signUpStatus: () => request<SignUpStatus>('/auth/signup'),
  signUp: (body: SignUpRequest) => post('/auth/signup', body),
  login: (body: LoginRequest) => request<LoginResponse>('/auth/login', body),
  startRecovery: (body: RecoveryStartRequest) => request<RecoveryStartResponse>('/auth/recovery/start', body),
  finishRecovery: (body: RecoveryFinishRequest) => post('/auth/recovery/finish', body),
  logout: () => post('/auth/logout', {}),
  changePassword: (userId: string, body: ChangePasswordRequest) => post('/account/password', body, userId),
  newRecoveryKey: (userId: string, body: NewRecoveryKeyRequest) => post('/account/recovery-key', body, userId),
  deleteAccount: (userId: string, body: DeleteAccountRequest) => post('/account/delete', body, userId),
  vaultPage: (userId: string, after: string | null) =>
    request<VaultPage>(`/vault/items${after === null ? '' : `?after=${after}`}`, undefined, userId),
  changeVault: (userId: string, changes: VaultChange[]) => post('/vault/changes', { changes }, userId),
  confirmRecoveryKey: (userId: string) => post('/account/recovery-confirmed', {}, userId),
}
