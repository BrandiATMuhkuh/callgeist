// Better Auth: users sign in with an account key, and the MCP plugin makes
// Callgeist the OAuth 2.1 authorization server that MCP clients (Claude, Codex,
// ChatGPT) use when they connect to /mcp.
import { betterAuth } from 'better-auth'
import { jwt } from 'better-auth/plugins'
import { mcp } from '@better-auth/mcp'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { passkey } from '@better-auth/passkey'
import { authDatabase, randomText } from './db.ts'

export const baseURL = process.env.CALLGEIST_URL ?? 'http://localhost:4400'
export const resource = baseURL + '/mcp'

export const auth = betterAuth({
  baseURL,
  basePath: '/api/auth',
  database: authDatabase,
  disabledPaths: ['/token'],
  // Railway's edge puts the visitor's address in X-Real-IP, so rate limits are per visitor.
  advanced: { ipAddress: { ipAddressHeaders: ['x-real-ip', 'x-forwarded-for'] } },
  // Account keys are long random secrets, so the password rules are about length only.
  // CALLGEIST_SIGNUPS=off: existing account keys keep working, no new accounts can be created.
  emailAndPassword: {
    enabled: true,
    disableSignUp: process.env.CALLGEIST_SIGNUPS === 'off',
    minPasswordLength: 32,
    maxPasswordLength: 128,
    autoSignIn: true,
  },
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource,
      loginPage: '/login',
      consentPage: '/consent',
      // DCR stays as a fallback for clients that don't do CIMD yet (deprecated in MCP 2026-07-28).
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: 'infer',
      refreshTokenReuseInterval: 0,
    }),
    // Client ID Metadata Documents (MCP 2026-07-28): the client_id is an HTTPS URL to the
    // client's own metadata JSON. The fetcher only reaches public addresses and never follows redirects.
    cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
    // Passkeys (Touch ID, Face ID, Windows Hello, security keys) as a second way to log in.
    // Discoverable credentials, so logging in needs no account name: just the fingerprint.
    passkey({
      rpID: new URL(baseURL).hostname,
      rpName: 'Callgeist',
      origin: baseURL,
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    }),
  ],
})

// An account key is `cg_<account>_<secret>`. Underneath it is an ordinary
// Better Auth email/password user with a synthetic email, so hashing, sessions
// and rate limiting come from Better Auth. Other sign-in methods can be linked later.
const keyPattern = /^cg_([a-z0-9]{12})_([A-Za-z0-9_-]{43})$/
export function newAccountKey() {
  const account = randomText(9)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '0')
    .slice(0, 12)
  return `cg_${account}_${randomText(32)}`
}
export function credentialsFor(accountKey: unknown) {
  const match = keyPattern.exec(String(accountKey ?? '').trim())
  if (!match) return null
  return { email: match[1] + '@accounts.callgeist.invalid', password: match[2] }
}
