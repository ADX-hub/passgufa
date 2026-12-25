import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts so these tests do not start the Cloudflare runtime.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/crypto/**/*.test.ts'],
  },
})
