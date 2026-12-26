import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { serviceWorker } from './pwa/plugin.ts'

export default defineConfig({
  plugins: [
    react(),
    // The browser tests set this, to use an empty database instead of the local one.
    cloudflare(process.env.TEST_STATE ? { persistState: { path: process.env.TEST_STATE } } : {}),
    serviceWorker(),
  ],
  build: {
    // Keep files separate: the security policy blocks ones built into the page.
    assetsInlineLimit: 0,
  },
})
