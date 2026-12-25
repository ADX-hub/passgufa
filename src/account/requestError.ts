import type { ApiErrorCode } from '../../shared/api.ts'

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
