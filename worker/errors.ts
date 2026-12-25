import type { ApiErrorCode } from '../shared/api.ts'

/** An error that is safe to show: it only ever carries a fixed code. */
export class ApiError extends Error {
  readonly code: ApiErrorCode
  readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429
  readonly retryAfterSeconds?: number

  constructor(code: ApiErrorCode, status: ApiError['status'], retryAfterSeconds?: number) {
    super(code)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}
