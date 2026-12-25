import { env, exports } from 'cloudflare:workers'
import type { KdfSettings, Sealed, SignUpRequest, VaultPage } from '../../shared/api.ts'

export const ORIGIN = 'https://app.example'

export function randomText(bytes: number): string {
  const binary = String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export const newKdf = (): KdfSettings => ({ salt: randomText(16), memoryKib: 65536, iterations: 3, parallelism: 1 })
export const wrappedKey = (): Sealed => ({ ciphertext: randomText(48), iv: randomText(12), cryptoVersion: 1 })
export const sealedItem = (bytes = 256): Sealed => ({
  ciphertext: randomText(bytes + 16),
  iv: randomText(12),
  cryptoVersion: 1,
})

let counter = 0
export const uniqueName = () => `fake.user.${++counter}`
export const uniqueIp = () => `203.0.${counter >> 8}.${++counter & 255}`

/** Acts like one browser: it keeps its own cookie and address. */
export class Browser {
  cookie = ''
  ip: string

  constructor(ip = uniqueIp()) {
    this.ip = ip
  }

  async send(method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/api${path}`, {
        method,
        body,
        headers: {
          'cf-connecting-ip': this.ip,
          ...(method === 'GET' ? {} : { origin: ORIGIN, 'content-type': 'application/json' }),
          ...(this.cookie ? { cookie: this.cookie } : {}),
          ...headers,
        },
      }),
    )
    const set = response.headers.get('set-cookie')
    if (set) this.cookie = /max-age=0/i.test(set) ? '' : set.split(';')[0]
    return response
  }

  post(path: string, body: unknown): Promise<Response> {
    return this.send('POST', path, JSON.stringify(body))
  }

  get(path: string): Promise<Response> {
    return this.send('GET', path)
  }

  async items(): Promise<VaultPage['items']> {
    const response = await this.get('/vault/items')
    if (response.status !== 200) throw new Error(`Could not list items: ${response.status}`)
    return ((await response.json()) as VaultPage).items
  }

  async signedIn(): Promise<boolean> {
    return (await this.get('/vault/items')).status === 200
  }
}

export function signUpBody(identifier = uniqueName()): SignUpRequest {
  return {
    userId: crypto.randomUUID(),
    identifier,
    kdf: newKdf(),
    loginKey: randomText(32),
    wrappedVaultKey: wrappedKey(),
    recoveryLoginKey: randomText(32),
    recoveryWrappedVaultKey: wrappedKey(),
  }
}

export async function newUser(identifier?: string) {
  const browser = new Browser()
  const body = signUpBody(identifier)
  const response = await browser.post('/auth/signup', body)
  if (response.status !== 201) throw new Error(`Sign-up failed: ${response.status} ${await response.text()}`)
  return { browser, body }
}

export async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error
}

export function userRow(id: string) {
  return env.DB.prepare('select * from users where id = ?').bind(id).first()
}

export async function wholeDatabase(): Promise<string> {
  const tables = ['users', 'sessions', 'vault_items', 'rate_limits']
  const results = await Promise.all(tables.map((table) => env.DB.prepare(`select * from ${table}`).all()))
  return JSON.stringify(results.map((result) => result.results))
}

/** Makes one kind of database change fail while `action` runs. */
export async function whileFailing(when: string, action: () => Promise<void>): Promise<void> {
  await env.DB.prepare(
    `create trigger broken before ${when} begin select raise(abort, 'pretend failure'); end`,
  ).run()
  try {
    await action()
  } finally {
    await env.DB.prepare('drop trigger broken').run()
  }
}
