// Writes src/vault/brandIcons.ts, so all brand icons ship together in one file.
// Run `npm run icons` after changing this list.
import { writeFileSync } from 'node:fs'
import * as simpleIcons from 'simple-icons'
import { faAmazon, faLinkedinIn, faMicrosoft, faSkype, faSlack, faYahoo } from '@fortawesome/free-brands-svg-icons'

const SLUGS = `instagram facebook x youtube gmail google whatsapp telegram signal messenger snapchat tiktok pinterest
reddit discord threads bluesky mastodon tumblr quora medium wechat line viber zoom twitch vimeo netflix spotify
applemusic youtubemusic soundcloud audible hbomax paramountplus crunchyroll plex imdb letterboxd goodreads apple
icloud android googleplay appstore googledrive googlephotos googlemaps googlecalendar googlepay applepay paypal
stripe wise revolut razorpay phonepe paytm visa mastercard americanexpress bankofamerica chase hdfcbank icicibank
hsbc barclays cashapp venmo coinbase binance robinhood zerodha ebay etsy aliexpress shopify target ikea swiggy
zomato ubereats uber lyft airbnb bookingdotcom expedia tripadvisor doordash instacart starbucks mcdonalds github
gitlab bitbucket stackoverflow npm docker cloudflare vercel netlify digitalocean hostinger godaddy namecheap
wordpress wix squarespace figma notion trello asana jira atlassian confluence linear airtable evernote dropbox box
obsidian todoist clickup mailchimp hubspot zendesk intercom protonmail proton protonvpn nordvpn expressvpn
bitwarden 1password lastpass dashlane steam epicgames playstation roblox ea ubisoft battledotnet riotgames unity
duolingo coursera udemy khanacademy edx strava fitbit garmin nike adidas samsung xiaomi oneplus sony huawei lg hp
dell lenovo asus intel nvidia amd airtel jio vodafone verizon atandt indigo airindia emirates lufthansa fedex ups
dhl usps anthropic claude perplexity huggingface kaggle behance dribbble patreon kofi substack buymeacoffee meta
zoho tplink`.split(/\s+/)

const ALIASES = {
  x: ['Twitter'],
  gmail: ['Google Mail'],
  battledotnet: ['Battle.net', 'Blizzard'],
  bookingdotcom: ['Booking'],
  atandt: ['AT&T'],
  protonmail: ['ProtonMail'],
  appstore: ['Apple App Store'],
}

const bySlug = new Map(Object.values(simpleIcons).map((icon) => [icon.slug, icon]))
const icons = SLUGS.map((slug) => {
  const icon = bySlug.get(slug)
  if (!icon) throw new Error(`Simple Icons has no "${slug}"`)
  return { id: slug, names: [icon.title, ...(ALIASES[slug] ?? [])], color: `#${icon.hex}`, box: '0 0 24 24', path: icon.path }
})

const fromFontAwesome = (id, name, color, { icon: [width, height, , , path] }) => {
  const size = Math.max(width, height)
  return { id, names: [name], color, box: `${(width - size) / 2} ${(height - size) / 2} ${size} ${size}`, path }
}
icons.push(
  fromFontAwesome('linkedin', 'LinkedIn', '#0A66C2', faLinkedinIn),
  fromFontAwesome('amazon', 'Amazon', '#232F3E', faAmazon),
  fromFontAwesome('microsoft', 'Microsoft', '#5E5E5E', faMicrosoft),
  fromFontAwesome('yahoo', 'Yahoo', '#6001D2', faYahoo),
  fromFontAwesome('slack', 'Slack', '#4A154B', faSlack),
  fromFontAwesome('skype', 'Skype', '#0078D4', faSkype),
)

const lines = icons.map((icon) => `  ${JSON.stringify(icon)},`)
writeFileSync(
  new URL('../src/vault/brandIcons.ts', import.meta.url),
  `// Made by scripts/make-icons.mjs. Do not edit by hand.
// Most icons: Simple Icons (https://simpleicons.org), CC0 1.0.
// Android: made by Google, CC BY 3.0. The full credit is in public/licences.txt.
// LinkedIn, Amazon, Microsoft, Yahoo, Slack and Skype: Font Awesome Free 7 by
// @fontawesome (https://fontawesome.com), CC BY 4.0. Copyright Fonticons, Inc.
// Brand names and logos belong to their owners.

export interface BrandIcon {
  id: string
  names: string[]
  color: string
  box: string
  path: string
}

export const BRAND_ICONS: BrandIcon[] = [
${lines.join('\n')}
]
`,
)
console.log(`${icons.length} icons written`)
