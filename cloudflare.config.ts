import { bindings, defineConfig } from 'cf/config'
import * as entrypoint from './worker/index.ts' with { type: 'cf-worker' }

export default defineConfig({
  worker: {
    name: 'password-manager',
    compatibilityDate: '2026-12-17',
    entrypoint,
    observability: {
      enabled: true,
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    env: {
      // Deliberately not a real ID: only the local database exists. It also stops
      // an accidental deploy from creating or finding an online database.
      DB: bindings.d1({ id: '00000000-0000-4000-8000-000000000000', name: 'password-manager' }),
      ROUGH_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 60, period: 60 } }),
      // The local value is in .dev.vars, which git ignores. See scripts/setup-local.mjs.
      SERVER_SECRET: bindings.secret(),
    },
  },
})
