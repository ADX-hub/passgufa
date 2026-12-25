import type { Context } from 'hono'
import { ApiError } from './errors.ts'

/** Reads the request as JSON and checks every part of it. */
export async function readBody<T>(c: Context, read: (value: unknown) => T): Promise<T> {
  let value: unknown
  try {
    value = await c.req.json()
  } catch (error) {
    // Too-large errors must keep their own reply.
    if (error instanceof ApiError || (error as Error | null)?.name === 'BodyLimitError') throw error
    throw new ApiError('invalid_request', 400)
  }
  return read(value)
}
