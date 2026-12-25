import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts so the browser code can be tested on its own.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'browser code',
          environment: 'node',
          include: ['tests/crypto/**/*.test.ts', 'tests/app/**/*.test.ts'],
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
