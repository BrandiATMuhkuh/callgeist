// Better Auth: users sign in with an account key, and the MCP plugin makes
// Callgeist the OAuth 2.1 authorization server that MCP clients (Claude, Codex,
// ChatGPT) use when they connect to /mcp.
import { betterAuth } from 'better-auth'
import { jwt } from 'better-auth/plugins'
import { mcp } from '@better-auth/mcp'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { passkey } from '@better-auth/passkey'
import { createAuthEndpoint, createAuthMiddleware, getSessionFromCtx, APIError } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import type { BetterAuthPlugin } from 'better-auth'
import { z } from 'zod'
import { authDatabase } from './db.ts'
import { loginCount, verifyKey } from './keys.ts'

export const baseURL = process.env.CALLGEIST_URL ?? 'http://localhost:4400'
export const resource = baseURL + '/mcp'

export const auth = betterAuth({
  baseURL,
  basePath: '/api/auth',
  database: authDatabase,
  disabledPaths: ['/token'],
  // Railway's edge puts the visitor's address in X-Real-IP, so rate limits are per visitor.
  advanced: { ipAddress: { ipAddressHeaders: ['x-real-ip', 'x-forwarded-for'] } },
  plugins: [
    accountKeys(),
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

// Logging in with an account key (see keys.ts). A Better Auth endpoint, so rate limits apply
// and the OAuth provider's hooks continue an AI client's login (oauth_query) after it.
function accountKeys() {
  return {
    id: 'account-key',
    // Never remove the last way to log in: a passkey goes only if a key or another passkey is left.
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/passkey/delete-passkey',
          handler: createAuthMiddleware(async (ctx) => {
            const session = await getSessionFromCtx(ctx)
            if (session && (await loginCount(session.user.id)) <= 1)
              throw new APIError('BAD_REQUEST', {
                message: 'This is your last way to log in. Add an account key first.',
              })
          }),
        },
      ],
    },
    endpoints: {
      signInAccountKey: createAuthEndpoint(
        '/sign-in/account-key',
        { method: 'POST', body: z.object({ key: z.string(), oauth_query: z.string().optional() }) },
        async (ctx) => {
          const found = await verifyKey(ctx.body.key, (hash, password) =>
            ctx.context.password.verify({ hash, password }),
          )
          const user = found && (await ctx.context.internalAdapter.findUserById(found.userId))
          if (!user) throw new APIError('UNAUTHORIZED', { message: 'That account key does not work.' })
          const session = await ctx.context.internalAdapter.createSession(user.id)
          await setSessionCookie(ctx, { session, user })
          return ctx.json({ redirect: false, user: { id: user.id } })
        },
      ),
    },
  } satisfies BetterAuthPlugin
}
