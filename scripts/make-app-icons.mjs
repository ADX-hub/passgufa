// Draws the installed app's icons from public/favicon.svg, using the Chrome or
// Edge on this computer. Run with: npm run app-icons
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const svg = readFileSync('public/favicon.svg', 'utf8')
// Phones cut these into their own shape, so the colour must fill the square.
const filled = svg.replace('rx="15"', 'rx="0"')
const smaller = filled.replace('viewBox="0 0 52 52"', 'viewBox="-6 -6 64 64"').replace('<rect width="52" height="52"', '<rect x="-6" y="-6" width="64" height="64"')

const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }))
for (const [name, size, picture] of [
  ['icon-192', 192, svg],
  ['icon-512', 512, svg],
  ['icon-maskable-512', 512, smaller],
  ['apple-touch-icon', 180, filled],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${picture}`)
  await page.screenshot({ path: `public/${name}.png`, omitBackground: true })
  await page.close()
}
await browser.close()
