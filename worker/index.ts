import { drizzle } from 'drizzle-orm/d1'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ApiErrorCode } from '../shared/api.ts'
import type { AppContext } from './context.ts'
import { ApiError } from './errors.ts'
import { clientIp } from './rateLimit.ts'
import { account } from './routes/account.ts'
import { auth } from './routes/auth.ts'
import { vault } from './routes/vault.ts'

const app = new Hono<AppContext>().basePath('/api')

app.use(async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('Strict-Transport-Security', 'max-age=31536000')
})

app.use(async (c, next) => {
  if (c.req.method !== 'GET') {
    // Only this site's own pages may ask for changes.
    if (c.req.header('origin') !== new URL(c.req.url).origin) throw new ApiError('wrong_origin', 403)
    if (c.req.header('content-type') !== 'application/json') throw new ApiError('invalid_request', 400)
  }
  c.set('db', drizzle(c.env.DB))
  c.set('ip', clientIp(c.req.raw.headers))
  await next()
})

// A quick, approximate filter. The exact limits are in the database.
app.use('/auth/*', async (c, next) => {
  const { success } = await c.env.ROUGH_LIMITER.limit({ key: c.var.ip })
  if (!success) throw new ApiError('too_many_tries', 429, 60)
  await next()
})

const tooLarge = () => {
  throw new ApiError('too_large', 413)
}
app.use('/auth/*', bodyLimit({ maxSize: 8 * 1024, onError: tooLarge }))
app.use('/account/*', bodyLimit({ maxSize: 8 * 1024, onError: tooLarge }))
app.use('/vault/*', bodyLimit({ maxSize: 2 * 1024 * 1024, onError: tooLarge }))

app.route('/auth', auth)
app.route('/account', account)
app.route('/vault', vault)

app.notFound((c) => c.json({ error: 'not_found' satisfies ApiErrorCode }, 404))

app.onError((error, c) => {
  if (error instanceof ApiError) {
    if (error.retryAfterSeconds !== undefined) c.header('Retry-After', String(error.retryAfterSeconds))
    return c.json({ error: error.code }, error.status)
  }
  // Never log the message: database errors can repeat the values being saved.
  console.error('Request failed', c.req.method, c.req.path, error.name)
  return c.json({ error: 'server_error' satisfies ApiErrorCode }, 500)
})

export default app
