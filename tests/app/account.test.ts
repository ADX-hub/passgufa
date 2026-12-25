import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoginRequest, RecoveryFinishRequest, SignUpRequest } from '../../shared/api.ts'
import { changePassword, recover, replaceRecoveryKey, signIn, signUp } from '../../src/account/account.ts'
import { RequestError } from '../../src/account/api.ts'
import { decryptItem, DecryptionError, encryptItem } from '../../src/crypto/vault.ts'

const PASSWORD = 'fake river lamp orbit'
const NEW_PASSWORD = 'fake candle moss train'
const address = (userId: string) => ({ userId, itemId: 'item' })

/** A pretend server that remembers one user, and everything it was ever sent. */
class PretendServer {
  user!: SignUpRequest
  sent: string[] = []
  failNext = false

  fetch = async (url: string, options: RequestInit): Promise<Response> => {
    const text = String(options.body)
    this.sent.push(`${url} ${JSON.stringify(options.headers)} ${text}`)
    if (this.failNext) {
      this.failNext = false
      throw new TypeError('network down')
    }
    const body = JSON.parse(text)
    const wrong = () => Response.json({ error: 'wrong_details' }, { status: 401 })
    switch (url) {
      case '/api/auth/signup':
        this.user = body
        break
      case '/api/auth/params':
        return Response.json(this.user.kdf)
      case '/api/auth/login':
        if ((body as LoginRequest).loginKey !== this.user.loginKey) return wrong()
        return Response.json({
          userId: this.user.userId,
          wrappedVaultKey: this.user.wrappedVaultKey,
          recoveryConfirmed: true,
        })
      case '/api/auth/recovery/start':
        if (body.recoveryLoginKey !== this.user.recoveryLoginKey) return wrong()
        return Response.json({
          userId: this.user.userId,
          recoveryWrappedVaultKey: this.user.recoveryWrappedVaultKey,
        })
      case '/api/auth/recovery/finish': {
        const { kdf, loginKey, wrappedVaultKey, newRecovery } = body as RecoveryFinishRequest
        this.user = { ...this.user, kdf, loginKey, wrappedVaultKey, ...newRecovery }
        break
      }
      case '/api/account/password':
      case '/api/account/recovery-key': {
        const { currentLoginKey, ...changes } = body
        if (currentLoginKey !== this.user.loginKey) return wrong()
        this.user = { ...this.user, ...changes }
        break
      }
    }
    return Response.json({ ok: true })
  }
}

let server: PretendServer
beforeEach(() => {
  server = new PretendServer()
  vi.stubGlobal('fetch', server.fetch)
})
afterEach(() => vi.unstubAllGlobals())

describe('account', () => {
  it('keeps only a vault key that cannot be exported', async () => {
    const exported = vi.spyOn(crypto.subtle, 'exportKey')
    const { unlocked } = await signUp('fake.user', PASSWORD)
    const again = await signIn('fake.user', PASSWORD)
    for (const { vaultKey } of [unlocked, again.unlocked]) {
      expect(vaultKey.extractable).toBe(false)
      await expect(crypto.subtle.exportKey('raw', vaultKey)).rejects.toThrow()
    }
    // Nothing that is kept can be exported, whatever it is called.
    for (const kept of Object.values(unlocked)) {
      if (kept instanceof CryptoKey) expect(kept.extractable).toBe(false)
    }
    expect(exported).toHaveBeenCalledTimes(2)
    exported.mockRestore()
  })

  it('keeps old items readable through login, password change, new recovery key and recovery', async () => {
    const created = await signUp('fake.user', PASSWORD)
    const { userId } = created.unlocked
    const item = await encryptItem(created.unlocked.vaultKey, address(userId), 'fake note')
    const read = (vaultKey: CryptoKey) => decryptItem(vaultKey, address(userId), item)

    const signedIn = await signIn('fake.user', PASSWORD)
    expect(await read(signedIn.unlocked.vaultKey)).toBe('fake note')

    const changed = await changePassword(signedIn.unlocked, PASSWORD, NEW_PASSWORD)
    expect(await read(changed.vaultKey)).toBe('fake note')
    await expect(signIn('fake.user', PASSWORD)).rejects.toThrow(RequestError)

    const secondKey = await replaceRecoveryKey(changed, NEW_PASSWORD)
    await expect(recover('fake.user', created.recoveryKey, PASSWORD)).rejects.toThrow('wrong_details')

    const recovered = await recover('fake.user', secondKey, PASSWORD)
    expect(await read(recovered.unlocked.vaultKey)).toBe('fake note')
    expect(recovered.recoveryKey).not.toBe(secondKey)
    expect(await read((await signIn('fake.user', PASSWORD)).unlocked.vaultKey)).toBe('fake note')

    // Look through everything the server was sent for anything it must never see.
    const sent = server.sent.join('\n')
    for (const secret of [PASSWORD, NEW_PASSWORD, 'fake note', created.recoveryKey, secondKey, recovered.recoveryKey]) {
      expect(sent).not.toContain(secret)
      expect(sent).not.toContain(secret.replaceAll('-', ''))
      expect(sent).not.toContain(Buffer.from(secret).toString('base64url'))
      expect(sent).not.toContain(encodeURIComponent(secret))
    }
  })

  it('refuses a wrong current password without changing anything', async () => {
    const { unlocked } = await signUp('fake.user', PASSWORD)
    const before = server.user
    await expect(changePassword(unlocked, 'fake wrong password', NEW_PASSWORD)).rejects.toThrow(DecryptionError)
    await expect(replaceRecoveryKey(unlocked, 'fake wrong password')).rejects.toThrow(DecryptionError)
    expect(server.user).toBe(before)
  })

  it('leaves the old password and recovery key working if the connection drops', async () => {
    const { unlocked, recoveryKey } = await signUp('fake.user', PASSWORD)
    server.failNext = true
    await expect(changePassword(unlocked, PASSWORD, NEW_PASSWORD)).rejects.toThrow('offline')
    server.failNext = true
    await expect(replaceRecoveryKey(unlocked, PASSWORD)).rejects.toThrow('offline')
    await signIn('fake.user', PASSWORD)
    await recover('fake.user', recoveryKey, NEW_PASSWORD)
  })

  it('never puts secrets in error messages', async () => {
    const { recoveryKey } = await signUp('fake.user', PASSWORD)
    const errors = await Promise.all([
      signIn('fake.user', NEW_PASSWORD).catch(String),
      recover('fake.user', `${recoveryKey}X`, NEW_PASSWORD).catch(String),
    ])
    expect(errors).toEqual(['RequestError: wrong_details', 'Error: Invalid recovery key'])
  })
})
