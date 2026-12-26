import { bindings, defineConfig } from 'cf/config'
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' }

/** The online database. The ID isn't a secret. See DEPLOY.md. */
const ONLINE_DATABASE: string | null = 'ed117820-8ac1-4bf3-985a-961b811346d9'

/**
 * Deliberately not a real ID: this one only ever exists on this computer. It
 * also stops a plain `cf deploy` from finding or creating an online database.
 */
const LOCAL_DATABASE = '00000000-0000-4000-8000-000000000000'

/** Builds that let people sign up. Every other build keeps sign-ups closed. */
const OPEN = ['local-open', 'online-open']
/** Builds meant for Cloudflare. 'online-off' has no web address. */
const ONLINE = ['online', 'online-open', 'online-off']

export default defineConfig(({ mode = '' }) => {
  const online = ONLINE.includes(mode)
  if (online && ONLINE_DATABASE === null) throw new Error('There is no online database yet. See DEPLOY.md.')
  return {
    worker: {
      name: 'passgufa',
      compatibilityDate: '2026-12-17',
      entrypoint,
      workersDev: online && mode !== 'online-off',
      // Otherwise each old version keeps its own address, even one with sign-ups open.
      previewUrls: false,
      observability: {
        enabled: true,
      },
      assets: {
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api/*'],
      },
      env: {
        DB: bindings.d1({ id: (online && ONLINE_DATABASE) || LOCAL_DATABASE, name: 'password-manager' }),
        ROUGH_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 60, period: 60 } }),
        // The local value is in .dev.vars, which git ignores. See scripts/setup-local.mjs.
        SERVER_SECRET: bindings.secret(),
        SIGN_UPS: bindings.text<'open' | 'closed'>(OPEN.includes(mode) ? 'open' : 'closed'),
      },
    },
  }
})
