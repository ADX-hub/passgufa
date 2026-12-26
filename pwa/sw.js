// The service worker. It stores the app's own public files, listed below when
// the app is built, and nothing else. It never stores a reply while running,
// so nothing about a vault can end up here. Requests to /api/ are left alone.

const VERSION = '__VERSION__'
/** Each file's address and the SHA-256 of its contents. */
const FILES = __FILES__

const PREFIX = 'app-'
const CACHE = PREFIX + VERSION

const OFFLINE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Password manager</title><h1>You're offline</h1><p>Connect to the internet, then open the app again.</p></html>`

async function sha256(response) {
  const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Stores every file or none, and only if each is exactly the one that was built. */
async function storeFiles() {
  const cache = await caches.open(CACHE)
  try {
    await Promise.all(
      Object.entries(FILES).map(async ([path, hash]) => {
        const response = await fetch(path, { cache: 'no-cache', credentials: 'omit' })
        if (!response.ok || response.redirected || (await sha256(response.clone())) !== hash) {
          throw new Error('A file of the app did not match')
        }
        await cache.put(path, response)
      }),
    )
  } catch (error) {
    await caches.delete(CACHE)
    throw error
  }
}

/** Keeps the version before this one too, as another tab may still be using it. */
async function removeOldFiles() {
  const old = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE)
  await Promise.all(old.slice(0, -1).map((name) => caches.delete(name)))
}

async function answer(request, isPage) {
  const path = isPage ? '/' : new URL(request.url).pathname
  const stored = (await (await caches.open(CACHE)).match(path)) ?? (await caches.match(path))
  if (stored) return stored
  try {
    return await fetch(request)
  } catch (error) {
    if (!isPage) throw error
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'" }
    return new Response(OFFLINE, { status: 503, headers })
  }
}

self.addEventListener('install', (event) => event.waitUntil(storeFiles()))
self.addEventListener('activate', (event) => event.waitUntil(removeOldFiles()))
// A new version waits until the user taps Update, or every tab is closed.
self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting()
})
self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return
  event.respondWith(answer(request, request.mode === 'navigate'))
})
