import type {
  ApiErrorCode,
  ChangePasswordRequest,
  KdfSettings,
  LoginRequest,
  LoginResponse,
  NewRecoveryKeyRequest,
  RecoveryFinishRequest,
  RecoveryStartRequest,
  RecoveryStartResponse,
  SignUpRequest,
} from '../../shared/api.ts'

/** Carries only a fixed code, never anything that was sent or received. */
export class RequestError extends Error {
  readonly code: ApiErrorCode | 'offline'
  readonly retryAfterSeconds: number

  constructor(code: RequestError['code'], retryAfterSeconds = 0) {
    super(code)
    this.name = 'RequestError'
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}

async function post<T>(path: string, body: object, userId?: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        // Lets the server notice if another tab has since signed in as someone else.
        ...(userId === undefined ? {} : { 'x-user-id': userId }),
      },
      body: JSON.stringify(body),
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

export const api = {
  params: (identifier: string) => post<KdfSettings>('/auth/params', { identifier }),
  signUp: (body: SignUpRequest) => post('/auth/signup', body),
  login: (body: LoginRequest) => post<LoginResponse>('/auth/login', body),
  startRecovery: (body: RecoveryStartRequest) => post<RecoveryStartResponse>('/auth/recovery/start', body),
  finishRecovery: (body: RecoveryFinishRequest) => post('/auth/recovery/finish', body),
  logout: () => post('/auth/logout', {}),
  changePassword: (userId: string, body: ChangePasswordRequest) => post('/account/password', body, userId),
  newRecoveryKey: (userId: string, body: NewRecoveryKeyRequest) => post('/account/recovery-key', body, userId),
  confirmRecoveryKey: (userId: string) => post('/account/recovery-confirmed', {}, userId),
}
