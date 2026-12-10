import { describe, it, expect, vi, afterEach } from 'vitest'
import { accountApi } from './account'
import { getAccessToken } from './client'

// A password or email change revokes every session server-side (security M-09) and
// answers with a fresh pair; this device must adopt it or it signs out at the next refresh.
describe('credential changes keep this device signed in', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })
  const answer = (body: unknown) => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => body,
    })) as unknown as typeof fetch
  }

  it('stores the pair a password change returns', async () => {
    answer({ ok: true, accessToken: 'new-access', refreshToken: 'new-refresh', expiresIn: 3600 })
    await accountApi.changePassword({ currentPassword: 'a', newPassword: 'bbbbbbbb' })
    expect(getAccessToken()).toBe('new-access')
    expect(localStorage.getItem('waffled.refresh')).toBe('new-refresh')
  })

  it('stores the pair an email change returns', async () => {
    answer({ ok: true, accessToken: 'mail-access', refreshToken: 'mail-refresh', expiresIn: 3600 })
    await accountApi.changeEmail({ email: 'x@y.co', currentPassword: 'a' })
    expect(getAccessToken()).toBe('mail-access')
  })

  it('leaves the session alone when an older server returns no pair', async () => {
    localStorage.setItem('waffled.access', 'kept')
    answer({ ok: true })
    await accountApi.changePassword({ currentPassword: 'a', newPassword: 'bbbbbbbb' })
    expect(getAccessToken()).toBe('kept')
  })
})
