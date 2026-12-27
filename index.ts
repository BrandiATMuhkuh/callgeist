// Callgeist: `bun index.ts`. One process, one SQLite file, nothing else to install.
//   CALLGEIST_URL        public address (default http://localhost:4400)
//   CALLGEIST_DATA       folder for callgeist.sqlite and the secret (default ./data)
//   CALLGEIST_SIGNUPS    "off" closes new account creation
//   PORT                 listen port (default: the port in CALLGEIST_URL, else 4400)
//   BETTER_AUTH_SECRET   optional; otherwise generated once into CALLGEIST_DATA
//
// Account-key login, OAuth for MCP clients (DCR and CIMD), the explorer page,
// connections to other MCP servers, and the stateless /mcp endpoint.
import { iconSignature } from './server/icon-link.ts'
import { httpsOnly } from './server/https-only.ts'
import { requireMcpAuth } from '@better-auth/mcp'
import { getMigrations } from 'better-auth/db/migration'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { auth, baseURL, providers, resource } from './server/auth/auth.ts'
import {
  addKey,
  emailFor,
  keyLabel,
  keyLimit,
  listKeys,
  loginCount,
  migrateKeys,
  newAccountId,
  parseKey,
  verifyKey,
} from './server/auth/keys.ts'
import { mcpHandler } from './server/mcp/mcp.ts'
import {
  connect,
  editServer,
  finishConnect,
  disconnect,
  refreshTools,
  serverSettings,
  signInRedirect,
} from './server/servers/downstream.ts'
import { sql, storage, keepLastLogin } from './server/db.ts'
import { safeFetch } from './server/safe-fetch.ts'
import { publicRoutes, markdownFor, wantsMarkdown, markdownLink, installLinks } from './server/public.ts'
import home from './web/site/host.html'
import developer from './web/developer/developer.html'
import login from './web/login/login.html'
import consent from './web/consent/consent.html'
import docsPage from './web/docs/docs.html'
import { publicServers } from './shared/public-servers.ts'

await (await getMigrations(auth.options)).runMigrations()
await migrateKeys()
await keepLastLogin()

const origin = new URL(baseURL).origin
const json = (body: unknown, status = 200) => Response.json(body, { status })
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })
const currentUser = async (req: Request) => (await auth.api.getSession({ headers: req.headers }))?.user

// Every dynamic route gets the same security headers.
type Handler = (req: Request & { params: Record<string, string> }) => Response | Promise<Response>
const secure =
  (handler: Handler): Handler =>
  async (req) => {
    const response = await handler(req)
    response.headers.set('cache-control', 'no-store')
    response.headers.set('referrer-policy', 'no-referrer')
    response.headers.set('x-content-type-options', 'nosniff')
    return response
  }
// JSON endpoints the explorer page posts to: same origin and signed in only.
// A request from Callgeist's own pages: its origin, sent as JSON (a plain cross-site form can't).
const sameSiteJson = (req: Request) =>
  req.headers.get('origin') === origin && (req.headers.get('content-type') ?? '').startsWith('application/json')

const signedInPost = (handler: (req: Request, userId: string) => Promise<Response>): Handler =>
  secure(async (req) => {
    if (req.headers.get('origin') !== origin) return new Response('Forbidden', { status: 403 })
    const user = await currentUser(req)
    if (!user) return new Response('Sign in first.', { status: 401 })
    try {
      return await handler(req, user.id)
    } catch (e) {
      return new Response((e as Error).message, { status: 500 })
    }
  })

// /mcp: Better Auth verifies the access token, then a fresh server is built for that user.
// Access tokens are signed JWTs checked without the database, so they would outlive a removed
// client or a deleted account until they expire. The user's consent for that client is checked
// too: removing the client (Settings) or the account ends its access at once.
const protectedMcp = requireMcpAuth(
  auth,
  async (request, claims) => {
    const clientId = String(claims.azp ?? claims.client_id ?? '')
    const [allowed] =
      await sql`SELECT 1 FROM oauthConsent WHERE userId = ${String(claims.sub)} AND clientId = ${clientId} LIMIT 1`
    if (!allowed)
      return new Response('Access was removed. Connect again.', {
        status: 401,
        headers: {
          'www-authenticate': `Bearer error="invalid_token", resource_metadata="${baseURL}/.well-known/oauth-protected-resource/mcp"`,
          'access-control-expose-headers': 'WWW-Authenticate',
        },
      })
    return mcpHandler.fetch(request, {
      authInfo: {
        token: '',
        clientId: String(claims.azp ?? claims.client_id ?? ''),
        scopes: String(claims.scope ?? '')
          .split(' ')
          .filter(Boolean),
        extra: { userId: claims.sub },
      },
    })
  },
  { resource },
)

// The explorer page's own MCP client: the same stateless handler as Claude and
// Codex, called in-process, plus the proxied tools so the page can list them.
const traces = new Map<string, object[]>()
async function withUserClient<T>(userId: string, use: (client: Client) => Promise<T>) {
  const requests = traces.get(userId) ?? []
  traces.set(userId, requests)
  const authInfo = { token: '', clientId: 'callgeist-explorer', scopes: [], extra: { userId, explorer: true } }
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    fetch: (url, init) => mcpHandler.fetch(new Request(url, init), { authInfo }),
  })
  const send = transport.send.bind(transport)
  transport.send = async (message, ...rest) => {
    if ('id' in message && 'method' in message && !['initialize', 'server/discover'].includes(message.method)) {
      const params = message.params as { name?: string; uri?: string; arguments?: unknown } | undefined // only read for the trace
      requests.unshift({
        id: message.id,
        method: message.method,
        tool: params?.name ?? params?.uri,
        input: JSON.stringify(params?.arguments),
      })
      requests.length = Math.min(requests.length, 10)
    }
    return send(message, ...rest)
  }
  const client = new Client({ name: 'callgeist-explorer', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } })
  await client.connect(transport)
  try {
    return await use(client)
  } finally {
    await client.close()
  }
}

// Where an AI client really comes from, for the consent page: anyone can register a client
// named "Claude", but not one at claude.ai. A CIMD client_id is the client's own HTTPS URL;
// otherwise the redirect_uri, which Better Auth checked against the client and signed into the query.
function clientSite(query: URLSearchParams) {
  for (const value of [query.get('client_id'), query.get('redirect_uri')])
    try {
      const url = new URL(value ?? '')
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.host
      if (url.protocol) return url.protocol.slice(0, -1) + ' app' // e.g. cursor:// → "cursor app"
    } catch {
      /* not a URL: try the next */
    }
  return null
}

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

const accountRoute = (
  handler: (
    body: { id?: unknown; account?: unknown; key?: unknown },
    user: { id: string; email: string },
    req: Request,
  ) => Promise<Response>,
): Handler =>
  secure(async (req) => {
    if (req.headers.get('origin') !== origin) return new Response('Forbidden', { status: 403 })
    const user = await currentUser(req)
    if (!user) return json({ error: 'Sign in first.' }, 401)
    return handler(await req.json().catch(() => ({})), user, req)
  })

// Icons of connected servers, fetched by Callgeist (public addresses only, no redirects
// to private ones) and cached, so pages and MCP Apps load them from Callgeist alone.
// Only hosts that some account connected are served, so this is not an open proxy.
const iconCache = new Map<string, { at: number; body: Uint8Array<ArrayBuffer> | null; type: string }>()
// Fetch with redirects followed by hand, so every hop goes through safeFetch (public addresses only).
async function follow(start: string) {
  let url = start
  for (let hop = 0; hop < 4; hop++) {
    const response = await safeFetch(url, { signal: AbortSignal.timeout(4000) }).catch(() => null)
    if (!response) return null
    const next = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url).href
      continue
    }
    return { response, url }
  }
  return null
}
// A body read up to `limit` bytes; null when it is longer (a server can't make us buffer gigabytes).
async function readLimited(response: Response, limit: number) {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.length
  }
  return body
}
// Image types served as icons. SVG is allowed: the icon route's CSP stops its scripts.
const iconTypes = /^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml)$/
async function imageAt(url: string) {
  const hit = await follow(url)
  if (!hit?.response.ok) return null
  const type = (hit.response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!iconTypes.test(type)) return null
  const body = await readLimited(hit.response, 300_000)
  return body?.length ? { body, type } : null
}
// Icons a homepage declares (<link rel="icon" / "apple-touch-icon">), the biggest first.
async function declaredIcons(page: string) {
  const hit = await follow(page)
  if (!hit?.response.ok || !(hit.response.headers.get('content-type') ?? '').includes('text/html')) return []
  const bytes = await readLimited(hit.response, 1_000_000)
  if (!bytes) return []
  const html = new TextDecoder().decode(bytes)
  const icons = []
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1].toLowerCase() ?? ''
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1]
    if (!href || !/(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed)(\s|$)/.test(rel)) continue
    const size = Number(/\bsizes\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? (rel.includes('apple') ? 180 : 32))
    try {
      icons.push({ url: new URL(href.replace(/&amp;/g, '&'), hit.url).href, size })
    } catch {
      /* not a URL: skip this icon */
    }
  }
  return icons
    .filter((i) => i.url.startsWith('https://'))
    .sort((a, b) => b.size - a.size)
    .map((i) => i.url)
}
async function serverIcon(host: string) {
  const hit = iconCache.get(host)
  // A found icon is kept a day; a miss only 5 minutes (it may be a network hiccup).
  if (hit && Date.now() - hit.at < (hit.body ? 24 * 3600_000 : 300_000)) return hit
  const main = host.split('.').slice(-2).join('.')
  // Public servers whose MCP host has no icon of its own: use the product's site.
  const site = publicServers.find((p) => new URL(p.url).hostname === host)?.site
  const origins = [...new Set([...(site ? [site] : []), `https://${host}`, `https://${main}`, `https://www.${main}`])]
  let found = { at: Date.now(), body: null as Uint8Array<ArrayBuffer> | null, type: '' }
  // The homepage's declared icon (usually sharper), then /favicon.ico, per origin.
  search: for (const origin of origins) {
    for (const url of [...(await declaredIcons(origin + '/')).slice(0, 3), origin + '/favicon.ico']) {
      const image = await imageAt(url)
      if (image) {
        found = { at: Date.now(), body: image.body as Uint8Array<ArrayBuffer>, type: image.type }
        break search
      }
    }
  }
  iconCache.set(host, found)
  return found
}

// The landing page and the docs answer agents that ask for Markdown (Accept:
// text/markdown) with the Markdown version; browsers get the HTML page (served by
// Bun from an internal path) with a Link header pointing at the Markdown.
const negotiated = (path: '/' | '/docs', internal: string, markdownPath: string) => async (req: Request) => {
  if (wantsMarkdown(req)) return markdownFor[path]()
  const headers = new Headers(req.headers)
  headers.delete('accept-encoding')
  const page = await fetch(`http://127.0.0.1:${port}${internal}`, { headers })
  const out = new Headers(page.headers)
  out.delete('content-encoding')
  out.delete('content-length')
  out.set('vary', 'Accept')
  out.set('link', markdownLink(markdownPath))
  return new Response(page.body, { status: page.status, headers: out })
}

// One log line per sign-in, discovery and MCP request: method, path (never the query,
// which can hold codes), status, the MCP method and protocol version, and the calling
// client. Enough to see how an AI client gets on when it connects; no tokens.
async function logged(req: Request, handle: () => Promise<Response> | Response) {
  const url = new URL(req.url)
  let rpc = ''
  if (url.pathname === '/mcp' && req.method === 'POST') {
    const body = await req
      .clone()
      .json()
      .catch(() => null)
    const first = Array.isArray(body) ? body[0] : body
    if (first?.method)
      rpc = ' ' + first.method + (first.params?.protocolVersion ? '@' + first.params.protocolVersion : '')
  }
  const response = await handle()
  const agent = (req.headers.get('user-agent') ?? '-').slice(0, 80)
  const version = req.headers.get('mcp-protocol-version')
  console.log(
    `[req] ${req.method} ${url.pathname}${rpc} -> ${response.status}${version ? ' mcp=' + version : ''}${req.headers.get('authorization') ? ' auth' : ''} ua="${agent}"`,
  )
  return response
}

const port = Number(process.env.PORT ?? (new URL(baseURL).port || 4400))

// Health: set once the server has fetched its own pages after starting. Railway only
// switches traffic to a new deployment when /healthz answers 200, so a release whose
// pages do not build (or whose database does not answer) never replaces a working one.
const health: { ok: boolean; failures: string[] } = { ok: false, failures: ['starting'] }
const selfCheckPaths = [
  '/',
  '/docs',
  '/login',
  '/consent',
  '/developer',
  '/favicon.ico',
  '/icons/icon-512.png',
  '/index.md',
  '/docs.md',
  '/skills/callgeist/SKILL.md',
  '/.well-known/agent-skills/index.json',
  '/mcp/server-card',
]

Bun.serve({
  port,
  hostname: process.env.HOST ?? (baseURL.startsWith('http://localhost') ? '127.0.0.1' : '0.0.0.0'),
  routes: httpsOnly(
    {
      // Better Auth: /api/auth/* plus the OAuth discovery documents MCP clients look for.
      '/server-icon/:host': async (req) => {
        const host = req.params.host.toLowerCase()
        // Public servers' icons for everyone; other hosts only for a signed-in user who connected
        // them (not an open image proxy, and nobody learns which hosts others use).
        const open =
          publicServers.some((p) => new URL(p.url).hostname === host) ||
          new URL(req.url).searchParams.get('s') === iconSignature(host)
        const user = open ? undefined : await currentUser(req)
        const known =
          /^[a-z0-9.-]+$/.test(host) &&
          (open ||
            (!!user &&
              (
                await sql`SELECT 1 FROM cg_connection WHERE user_id = ${user.id}
                AND (url LIKE ${'https://' + host + '/%'} OR url = ${'https://' + host}) LIMIT 1`
              ).length > 0))
        const icon = known ? await serverIcon(host) : null
        const cache = 'private, max-age=86400'
        if (!icon?.body)
          return new Response('No icon', { status: 404, headers: { 'cache-control': 'private, max-age=300' } })
        return new Response(icon.body as Uint8Array<ArrayBuffer>, {
          headers: {
            'content-type': icon.type,
            'cache-control': cache,
            // Opened directly, an SVG would be a page on our origin: no scripts, no requests.
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            'x-content-type-options': 'nosniff',
          },
        })
      },
      '/healthz': async () => {
        const database = await sql`SELECT 1 AS ok`.then(
          () => true,
          () => false,
        )
        const ok = health.ok && database
        return json({ ok, failures: database ? health.failures : [...health.failures, 'database'] }, ok ? 200 : 503)
      },
      '/api/auth/*': (req) => logged(req, () => auth.handler(req)),
      '/.well-known/*': (req) => logged(req, () => auth.handler(req)),
      // MCP clients POST here with a token. A person who opens the link in a browser gets a
      // page instead of a JSON error: how to add it to their AI.
      '/mcp': async (req) => {
        if (
          req.method === 'GET' &&
          !req.headers.get('authorization') &&
          req.headers.get('accept')?.includes('text/html')
        ) {
          return redirect((await currentUser(req)) ? '/settings' : '/?from=mcp')
        }
        return logged(req, () => protectedMcp(req))
      },

      // Pages (Bun bundles each HTML file with its scripts and styles). They hold no
      // user data; they load everything from the signed-in JSON routes below.
      // Icons for browsers, favicon services and MCP clients (the server info lists them).
      '/favicon.ico': new Response(await Bun.file(import.meta.dir + '/assets/favicon.ico').bytes(), {
        headers: { 'content-type': 'image/x-icon', 'cache-control': 'public, max-age=86400' },
      }),
      '/apple-touch-icon.png': new Response(await Bun.file(import.meta.dir + '/assets/icons/icon-180.png').bytes(), {
        headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
      }),
      // Brand logos (CC0, see brand/LICENSE.md) at fixed paths, for scripts that build the signed-in pages.
      '/brand/:file': (req) => {
        const file = req.params.file
        if (!/^[a-z-]+\.svg$/.test(file)) return new Response('Not found', { status: 404 })
        const svg = Bun.file(import.meta.dir + '/assets/brand/' + file)
        return svg.size
          ? new Response(svg, {
              headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' },
            })
          : new Response('Not found', { status: 404 })
      },
      '/icons/:file': (req) => {
        const file = req.params.file
        if (!/^icon-(32|180|512)\.png$/.test(file)) return new Response('Not found', { status: 404 })
        return new Response(Bun.file(import.meta.dir + '/assets/icons/' + file), {
          headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
        })
      },
      '/': negotiated('/', '/_page/home', '/index.md'),
      '/_page/home': home,
      '/docs': negotiated('/docs', '/_page/docs', '/docs.md'),
      '/_page/docs': docsPage,
      ...publicRoutes,
      '/connections': home,
      '/apps': home,
      '/settings': home,
      '/apps/:id': home,
      '/developer': developer,
      '/login': login,
      // Which outside logins are set up, so the login page shows only those buttons.
      '/login/options': () => json(providers),
      '/consent': consent,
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
      // Merge another account into this one (proved with one of its keys): its servers, apps and
      // passkeys move here, then it is deleted. Its keys and its AI access end with it.
      '/account/merge': {
        POST: accountRoute(async ({ key }, user) => {
          const ctx = await auth.$context
          const found = await verifyKey(key, (hash, password) => ctx.password.verify({ hash, password }))
          if (!found) return json({ error: 'That key does not open a Callgeist account.' }, 400)
          const other = found.userId
          if (other === user.id)
            return json({ error: 'That is a key of this account. Use a key of the other one.' }, 400)
          const renamed: string[] = []
          const moved = await sql.begin(async (tx) => {
            const taken = new Set(
              (await tx<{ prefix: string }[]>`SELECT prefix FROM cg_connection WHERE user_id = ${user.id}`).map(
                (r) => r.prefix,
              ),
            )
            const servers = await tx<{ prefix: string }[]>`SELECT prefix FROM cg_connection WHERE user_id = ${other}`
            for (const { prefix } of servers) {
              let name = prefix
              for (let n = 2; taken.has(name); n++) name = `${prefix}-${n}`
              if (name !== prefix) renamed.push(`${prefix} → ${name}`)
              taken.add(name)
              await tx`UPDATE cg_connection SET user_id = ${user.id}, prefix = ${name} WHERE user_id = ${other} AND prefix = ${prefix}`
            }
            const [{ apps }] = await tx<
              { apps: number }[]
            >`SELECT count(*) AS apps FROM cg_app WHERE user_id = ${other}`
            await tx`UPDATE cg_app SET user_id = ${user.id} WHERE user_id = ${other}`
            const [{ passkeys }] = await tx<
              { passkeys: number }[]
            >`SELECT count(*) AS passkeys FROM passkey WHERE userId = ${other}`
            await tx`UPDATE passkey SET userId = ${user.id} WHERE userId = ${other}`
            // Its Google login comes along, unless this account already has one.
            await tx`UPDATE account SET userId = ${user.id} WHERE userId = ${other} AND providerId != 'credential'
            AND providerId NOT IN (SELECT providerId FROM account WHERE userId = ${user.id})`
            await tx`INSERT OR IGNORE INTO cg_leaving (user_id) VALUES (${other})` // may lose its last login
            for (const table of ['cg_pending_login', 'cg_account_key'])
              await tx.unsafe(`DELETE FROM ${table} WHERE user_id = ?`, [other])
            for (const table of ['oauthConsent', 'oauthRefreshToken', 'oauthAccessToken', 'session', 'account'])
              await tx.unsafe(`DELETE FROM "${table}" WHERE userId = ?`, [other])
            await tx`DELETE FROM "user" WHERE id = ${other}`
            await tx`DELETE FROM cg_leaving WHERE user_id = ${other}`
            return { servers: servers.length, apps: Number(apps), passkeys: Number(passkeys) }
          })
          return json({ ...moved, renamed })
        }),
      },
      '/account/delete': {
        POST: accountRoute(async ({ account }, user) => {
          if (String(account ?? '').trim() !== user.email.split('@')[0])
            return json({ error: 'That is not your account ID.' }, 400)
          // All or nothing; listed in cg_leaving so its last login may go too.
          await sql.begin(async (tx) => {
            await tx`INSERT OR IGNORE INTO cg_leaving (user_id) VALUES (${user.id})`
            for (const table of ['cg_connection', 'cg_pending_login', 'cg_app', 'cg_account_key'])
              await tx.unsafe(`DELETE FROM ${table} WHERE user_id = ?`, [user.id])
            for (const table of [
              'oauthConsent',
              'oauthRefreshToken',
              'oauthAccessToken',
              'session',
              'account',
              'passkey',
            ])
              await tx.unsafe(`DELETE FROM "${table}" WHERE userId = ?`, [user.id])
            await tx`DELETE FROM "user" WHERE id = ${user.id}`
            await tx`DELETE FROM cg_leaving WHERE user_id = ${user.id}`
          })
          return json({})
        }),
      },
      '/consent/info': {
        GET: secure(async (req) => {
          if (!(await currentUser(req))) return json({ error: 'Sign in first.' }, 401)
          const clientId = new URL(req.url).searchParams.get('client_id')
          const client = clientId
            ? await auth.api
                .getOAuthClientPublic({ query: { client_id: clientId }, headers: req.headers })
                .catch(() => null)
            : null
          return json({ name: client?.client_name ?? 'An AI app', site: clientSite(new URL(req.url).searchParams) })
        }),
      },

      '/trace': {
        GET: secure(async (req) => {
          const user = await currentUser(req)
          if (!user) return json({ error: 'Sign in first.' }, 401)
          return json({ server: 'callgeist', pid: process.pid, requests: traces.get(user.id) ?? [] })
        }),
      },
      '/app': {
        GET: secure(async (req) => {
          const user = await currentUser(req)
          if (!user) return json({ error: 'Sign in first.' }, 401)
          return json(
            await withUserClient(user.id, async (client) => {
              const result = await client.listTools()
              return {
                ...(result._meta?.['callgeist.com/discovery'] as object),
                tools: result.tools,
                version: client.getNegotiatedProtocolVersion(),
                mcpUrl: resource,
              }
            }),
          )
        }),
      },
      '/call': {
        POST: signedInPost(async (req, userId) =>
          json(await withUserClient(userId, async (client) => client.callTool(await req.json()))),
        ),
      },
      '/resources': {
        POST: signedInPost(async (_req, userId) =>
          json(
            await withUserClient(userId, async (client) => {
              const [files, templates] = await Promise.all([client.listResources(), client.listResourceTemplates()])
              return {
                resources: files.resources,
                templates: templates.resourceTemplates,
                errors: {
                  ...(files._meta?.errors as object),
                  ...(templates._meta?.errors as object),
                  ...(files._meta?.skillErrors as object),
                },
              }
            }),
          ),
        ),
      },
      '/read': {
        POST: signedInPost(async (req, userId) => {
          const { uri } = await req.json()
          return json(await withUserClient(userId, async (client) => (await client.readResource({ uri })).contents))
        }),
      },
      '/connections/update': {
        POST: signedInPost(async (req, userId) => {
          const { action, prefix, url, clientId, headers, name, signIn } = await req.json()
          if (action === 'connect')
            return json(
              await connect(
                userId,
                String(prefix ?? '')
                  .trim()
                  .toLowerCase(),
                url,
                clientId || undefined,
                headers ?? undefined,
              ),
            )
          if (action === 'edit')
            return json(
              await editServer(userId, String(prefix), {
                name,
                url: url || undefined,
                headers,
                signIn,
                keepHeaders: true,
              }),
            )
          if (action === 'disconnect') {
            await disconnect(userId, prefix)
            return json({})
          }
          if (action === 'refresh') {
            await refreshTools(userId, prefix)
            return json({})
          }
          return new Response('Unknown action', { status: 400 })
        }),
      },
      // One server's settings for the Edit dialog (header names only, never their values).
      '/connections/settings': {
        GET: secure(async (req) => {
          const user = await currentUser(req)
          if (!user) return json({ error: 'Sign in first.' }, 401)
          try {
            return json(await serverSettings(user.id, new URL(req.url).searchParams.get('prefix') ?? ''))
          } catch (e) {
            return json({ error: e instanceof Error ? e.message : String(e) }, 404)
          }
        }),
      },
      // A sign-in the AI started with add_server: continue only for the same signed-in user.
      '/connections/sign-in': {
        GET: secure(async (req) => {
          const url = new URL(req.url)
          const user = await currentUser(req)
          if (!user) return redirect('/login?' + new URLSearchParams({ next: url.pathname + url.search }))
          const target = await signInRedirect(user.id, url.searchParams.get('state'))
          return redirect(target ?? '/connections?status=expired')
        }),
      },
      '/connections/callback': {
        GET: secure(async (req) => {
          const user = await currentUser(req)
          if (!user) return redirect('/login')
          const query = new URL(req.url).searchParams
          if (query.get('error')) return redirect('/connections?status=cancelled')
          try {
            const prefix = await finishConnect(user.id, query.get('state'), query.get('code'), query.get('iss'))
            return redirect('/connections?' + new URLSearchParams({ status: 'connected', prefix }))
          } catch {
            return redirect('/connections?status=failed')
          }
        }),
      },
      '/comparison': new Response('Not found', { status: 404 }),
    },
    {
      baseURL,
      port,
      strictPages: ['/login', '/consent', '/developer', '/_page/docs'],
      development: process.env.NODE_ENV === 'development',
    },
  ),
  // Hot reload (Bun rebuilds the pages and reloads the browser) only for `bun run dev`.
  development: process.env.NODE_ENV === 'development' ? { hmr: true } : false,
  fetch: () => redirect('/'),
})
const [{ n: accounts }] = await sql`SELECT count(*) AS n FROM "user"`

// Fetch every page once (this also makes Bun bundle them). In production a failure
// stops the process, so the deployment fails its health check and is not used.
health.failures = []
for (const path of selfCheckPaths) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' }).catch((e) => ({
    status: 0,
    statusText: e.message,
  }))
  if (response.status !== 200) health.failures.push(`${path} -> ${response.status} ${response.statusText}`)
}
health.ok = health.failures.length === 0
if (!health.ok) {
  console.error('Self-check failed:', health.failures.join('; '))
  if (process.env.NODE_ENV !== 'development') process.exit(1)
}
console.log(
  `Callgeist on ${baseURL}  ·  MCP: ${resource}  ·  data: ${storage.file} (${storage.existing ? 'existing' : 'new'} database, ${accounts} accounts)`,
)
