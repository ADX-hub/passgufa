import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), cloudflare()],
  build: {
    // Keep files separate: the security policy blocks ones built into the page.
    assetsInlineLimit: 0,
  },
})
