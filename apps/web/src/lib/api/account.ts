// Self-service account settings — the "My Profile" + "My Account" panels in
// Settings let a signed-in member change their OWN profile, email, and password
// (everything else is admin-managed in Family & People). Mirrors
// apps/api/src/modules/account/account.ts.
import { apiGet, apiSend, setSession } from './client'

// A password or email change revokes every session (security M-09); the server hands
// this device a fresh pair so it stays signed in.
type CredentialChange = { ok: true; accessToken?: string; refreshToken?: string }
const keepSession = (r: CredentialChange) => {
  if (r.accessToken && r.refreshToken) setSession(r.accessToken, r.refreshToken)
  return r
}

export interface AccountInfo {
  personId: string
  name: string
  avatarEmoji: string | null
  colorHex: string | null
  birthday: string | null
  isAdmin: boolean
  memberType: string
  hasAccount: boolean
  hasPin: boolean
  email: string | null
  hasPassword: boolean
  provider: 'password' | 'oidc' | 'none'
}

export const accountApi = {
  get: () => apiGet<AccountInfo>('/api/account'),
  updateProfile: (patch: { name?: string; avatarEmoji?: string; colorHex?: string; birthday?: string | null }) =>
    apiSend<{ ok: true }>('PUT', '/api/account/profile', patch),
  changePassword: (b: { currentPassword: string; newPassword: string }) =>
    apiSend<CredentialChange>('PUT', '/api/account/password', b).then(keepSession),
  changeEmail: (b: { email: string; currentPassword: string }) =>
    apiSend<CredentialChange>('PUT', '/api/account/email', b).then(keepSession),
  // Kiosk PIN (self-service; the API route is self-or-admin). 4–8 digits.
  setPin: (personId: string, pin: string) => apiSend<{ ok: true }>('PUT', `/api/persons/${personId}/pin`, { pin }),
  removePin: (personId: string) => apiSend<{ ok: true }>('DELETE', `/api/persons/${personId}/pin`),
}
