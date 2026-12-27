// Account routes: create, log in, what Settings shows, AI clients and account keys.
import { auth, baseURL, providers, resource } from '../auth/auth.ts'
import { addKey, emailFor, keyLabel, keyLimit, listKeys, loginCount, newAccountId, parseKey } from '../auth/keys.ts'
import { sql } from '../db.ts'
import { installLinks } from '../public.ts'
import { origin } from '../config.ts'
import { accountRoute, currentUser, sameSiteJson } from '../http/guards.ts'
import { json, routes, secure } from '../http/respond.ts'

// Sign in by forwarding to Better Auth's account-key endpoint (auth.ts), so cookies, rate
// limits and the OAuth "continue after login" step (oauth_query) all apply unchanged.
async function signIn(req: Request, accountKey: string, oauthQuery?: string) {
  if (!parseKey(accountKey)) return json({ error: 'That is not a Callgeist account key.' }, 400)
  const response = await auth.handler(
    new Request(baseURL + '/api/auth/sign-in/account-key', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin,
        cookie: req.headers.get('cookie') ?? '',
        // Better Auth's rate limit counts per visitor address.
        ...Object.fromEntries(
          ['x-real-ip', 'x-forwarded-for'].flatMap((h) => (req.headers.has(h) ? [[h, req.headers.get(h)!]] : [])),
        ),
      },
      body: JSON.stringify({ key: accountKey.trim(), ...(oauthQuery && { oauth_query: oauthQuery }) }),
    }),
  )
  if (response.status === 401)
    return json({ error: 'That account key does not work. It may have been removed in Settings.' }, 401)
  return response
}

export const accountRoutes = routes({
  '/account/create': {
    POST: secure(async (req) => {
      if (!sameSiteJson(req)) return new Response('Forbidden', { status: 403 })
      if (process.env.CALLGEIST_SIGNUPS === 'off')
        return json({ error: 'New accounts are closed on this server.' }, 403)
      const account = newAccountId()
      const ctx = await auth.$context
      const now = new Date()
      const user = await ctx.internalAdapter.createUser(
        { email: emailFor(account), name: 'Callgeist user', emailVerified: false, createdAt: now, updatedAt: now },
        { method: 'account-key' },
      )
      return json({ key: await addKey(user.id, account) })
    }),
  },
  '/account/login': {
    POST: secure(async (req) => {
      // Only from Callgeist's own pages: another site must not log a visitor into its account.
      if (!sameSiteJson(req)) return new Response('Forbidden', { status: 403 })
      const { key, oauthQuery } = await req.json()
      return signIn(req, key, oauthQuery)
    }),
  },
  '/account/info': {
    GET: secure(async (req) => {
      const user = await currentUser(req)
      if (!user) return json({ error: 'Sign in first.' }, 401)
      // AI clients (Claude, Codex, ChatGPT…) this account allowed, and when each last refreshed its access.
      const clients = await sql`
      SELECT k.clientId AS id, coalesce(c.name, 'Unnamed client') AS name, min(k.createdAt) AS allowedAt,
        (SELECT max(t.createdAt) FROM oauthRefreshToken t WHERE t.clientId = k.clientId AND t.userId = ${user.id}) AS lastUsed
      FROM oauthConsent k LEFT JOIN oauthClient c ON c.clientId = k.clientId
      WHERE k.userId = ${user.id} GROUP BY k.clientId ORDER BY lastUsed DESC`
      const passkeys =
        await sql`SELECT id, name, deviceType, backedUp, createdAt FROM passkey WHERE userId = ${user.id} ORDER BY createdAt`
      return json({
        account: user.email.split('@')[0],
        createdAt: user.createdAt,
        mcpUrl: resource,
        clients,
        installLinks,
        passkeys,
        providers,
        linked:
          await sql`SELECT providerId AS provider, createdAt FROM account WHERE userId = ${user.id} AND providerId != 'credential'`,
        keys: (await listKeys(user.id)).map((k) => ({
          id: k.id,
          label: keyLabel(user.email.split('@')[0], k.hint),
          createdAt: k.created_at,
          lastUsed: k.last_used_at,
        })),
      })
    }),
  },
  '/account/clients/remove': {
    POST: accountRoute(async ({ id }, user) => {
      // Without consent its access token stops working at once (/mcp checks it); it has to ask again.
      await sql`DELETE FROM oauthConsent WHERE userId = ${user.id} AND clientId = ${String(id)}`
      await sql`DELETE FROM oauthRefreshToken WHERE userId = ${user.id} AND clientId = ${String(id)}`
      await sql`DELETE FROM oauthAccessToken WHERE userId = ${user.id} AND clientId = ${String(id)}`
      return json({})
    }),
  },
  // Account keys: add as many as you like (up to keyLimit), remove any but your last way to log in.
  '/account/keys/add': {
    POST: accountRoute(async (_body, user) => {
      if ((await listKeys(user.id)).length >= keyLimit)
        return json({ error: `You have ${keyLimit} keys. Remove one first.` }, 400)
      return json({ key: await addKey(user.id, user.email.split('@')[0]) })
    }),
  },
  '/account/keys/remove': {
    POST: accountRoute(async ({ id }, user, req) => {
      const last = { error: 'This is your last way to log in. Add a passkey or another key first.' }
      if ((await loginCount(user.id)) <= 1) return json(last, 400)
      // The database refuses to remove the last login (db.ts), even when two removals race.
      const removed = await sql`DELETE FROM cg_account_key WHERE id = ${String(id)} AND user_id = ${user.id}`
        .then(() => true)
        .catch(() => false)
      if (!removed) return json(last, 400)
      // Whoever logged in with that key (say it leaked) is logged out; this browser stays in.
      const current = await auth.api.getSession({ headers: req.headers })
      await sql`DELETE FROM session WHERE userId = ${user.id} AND id != ${current?.session.id ?? ''}`
      return json({})
    }),
  },
})
