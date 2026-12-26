import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts so the browser code can be tested on its own.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'browser code',
          // Password stretching is slow on purpose, and slower on a busy computer.
          testTimeout: 20_000,
          environment: 'node',
          include: ['tests/crypto/**/*.test.ts', 'tests/app/**/*.test.ts'],
        },
      },
      {
        test: {
          // The built app in the Chrome or Edge on this computer, with an empty profile.
          name: 'real browser',
          environment: 'node',
          include: ['tests/browser/**/*.test.ts'],
          globalSetup: ['tests/browser/server.ts'],
          testTimeout: 40_000,
          hookTimeout: 40_000,
        },
      },
      {
        // Runs in Cloudflare's local runtime with a temporary, empty database.
        plugins: [
          cloudflareTest(async () => ({
            config: true,
            miniflare: {
              bindings: {
                SERVER_SECRET: 'fake-secret-for-tests-only-0123456789',
                // Most tests need new accounts. signUps.test.ts covers the closed setting.
                SIGN_UPS: 'open',
                TEST_MIGRATIONS: await readD1Migrations('migrations'),
              },
            },
          })),
        ],
        test: {
          name: 'api',
          include: ['tests/api/**/*.test.ts'],
          setupFiles: ['tests/api/setup.ts'],
        },
      },
    ],
  },
})
