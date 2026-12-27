// Per-user downstream MCP servers. Every operation opens a short-lived client,
// does its work and closes it again; OAuth state lives (encrypted) in SQLite.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type {
  OAuthClientProvider,
  OAuthClientMetadata,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
  Tool,
} from '@modelcontextprotocol/client'
import { sql, seal, open, randomText } from '../db.ts'
import { baseURL } from '../auth/auth.ts'
import { safeFetch, allowLoopback } from '../safe-fetch.ts'

const info = { name: 'callgeist', version: '0.1.0' }
const callback = baseURL + '/connections/callback'
export const prefixPattern = /^[a-z0-9][a-z0-9-]{0,30}$/

// OAuth state for one server, stored sealed in the oauth column.
interface LoginData {
  nonce?: string
  client?: StoredOAuthClientInformation
  tokens?: StoredOAuthTokens
  verifier?: string
  discovery?: OAuthDiscoveryState
  headers?: Record<string, string> // extra request headers (API keys), set in the Edit dialog
}
interface ConnectionRow {
  user_id: string
  prefix: string
  url: string
  oauth: string | null
  tools: string
  instructions: string | null
  error: string | null
  protocol: string | null
  updated_at: number | bigint
}
interface PendingRow {
  state: string
  user_id: string
  prefix: string
  url: string
  oauth: string
  redirect: string | null
  created_at: number | bigint
}

export function checkUrl(value: string | URL) {
  const url = new URL(value)
  const local = allowLoopback && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.hash || url.search) {
    throw Error('Use a public HTTPS MCP URL without credentials, query or fragment.')
  }
  return url
}
// For URLs the remote server hands us (OAuth endpoints, the sign-in page): HTTPS and no
// embedded credentials, but a query string is normal there (?client_id=…&state=…).
function checkRemote(value: string | URL) {
  const url = new URL(value)
  const local = allowLoopback && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !local) || url.username || url.password)
    throw Error('Refusing non-HTTPS or credentialed URL from the remote server.')
  return url
}
// Rotating refresh tokens: share one refresh between parallel calls (see proxy-test).
const refreshes = new Map<string, Promise<Response>>()
// A connected server's answer is cut off past this size, so no server can make Callgeist
// hold gigabytes in memory. MCP Apps' pages are a few hundred KB.
const maxResponse = 16 * 1024 * 1024
function capped(response: Response) {
  if (!response.body) return response
  let size = 0
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.length
      if (size > maxResponse) controller.error(Error(`The server's answer is over ${maxResponse >> 20} MB.`))
      else controller.enqueue(chunk)
    },
  })
  return new Response(response.body.pipeThrough(limit), response)
}
function remoteFetch(input: string | URL | Request, init?: RequestInit) {
  checkRemote(typeof input === 'object' && 'url' in input ? input.url : input)
  const send = () => safeFetch(input, init).then(capped)
  const body =
    init?.body instanceof URLSearchParams
      ? init.body
      : typeof init?.body === 'string'
        ? new URLSearchParams(init.body)
        : undefined
  const token = body?.get('grant_type') === 'refresh_token' && body.get('refresh_token')
  if (!token) return send()
  if (!refreshes.has(token)) {
    const pending = send()
    refreshes.set(token, pending)
    pending.finally(() => setTimeout(() => refreshes.delete(token), 60_000)).catch(() => {})
  }
  return refreshes.get(token)!.then((response) => response.clone())
}

// OAuthClientProvider backed by a plain object that the caller persists.
class Login implements OAuthClientProvider {
  data: LoginData
  onChange?: () => Promise<void>
  clientMetadata: OAuthClientMetadata
  redirect?: string
  constructor(state: LoginData, onChange?: () => Promise<void>) {
    this.data = state
    this.onChange = onChange
    this.clientMetadata = {
      client_name: 'Callgeist',
      redirect_uris: [callback],
      response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
    }
  }
  get redirectUrl() {
    return callback
  }
  state() {
    return (this.data.nonce ??= randomText(24))
  }
  clientInformation() {
    return this.data.client
  }
  saveClientInformation(client: StoredOAuthClientInformation) {
    this.data.client = client
    return this.onChange?.()
  }
  tokens() {
    return this.data.tokens
  }
  saveTokens(tokens: StoredOAuthTokens) {
    this.data.tokens = tokens
    return this.onChange?.()
  }
  saveCodeVerifier(verifier: string) {
    this.data.verifier = verifier
  }
  codeVerifier() {
    return this.data.verifier!
  }
  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.data.discovery = state
  }
  discoveryState() {
    return this.data.discovery
  }
  redirectToAuthorization(url: URL) {
    this.redirect = checkRemote(url.href ?? url).href
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    if (scope === 'all' || scope === 'tokens') delete this.data.tokens
    if (scope === 'all' || scope === 'client') delete this.data.client
    if (scope === 'all' || scope === 'verifier') delete this.data.verifier
    if (scope === 'all' || scope === 'discovery') delete this.data.discovery
    return this.onChange?.()
  }
}

// Storage for connections and pending sign-ins. Every query is async (Bun.sql).
const rows = {
  list: async (userId: string) =>
    await sql<ConnectionRow[]>`SELECT * FROM cg_connection WHERE user_id = ${userId} ORDER BY prefix`,
  get: async (userId: string, prefix: string): Promise<ConnectionRow | undefined> =>
    (await sql<ConnectionRow[]>`SELECT * FROM cg_connection WHERE user_id = ${userId} AND prefix = ${prefix}`)[0],
  upsert: async (
    userId: string,
    prefix: string,
    url: string,
    oauth: string,
    tools: string,
    instructions: string | null,
    error: string | null,
  ) =>
    await sql`
    INSERT INTO cg_connection (user_id, prefix, url, oauth, tools, instructions, error, updated_at)
    VALUES (${userId}, ${prefix}, ${url}, ${oauth}, ${tools}, ${instructions}, ${error}, ${Date.now()})
    ON CONFLICT (user_id, prefix) DO UPDATE SET url = excluded.url, oauth = excluded.oauth, tools = excluded.tools,
      instructions = excluded.instructions, error = excluded.error, updated_at = excluded.updated_at`,
  saveProtocol: async (userId: string, prefix: string, protocol: string | null) =>
    await sql`UPDATE cg_connection SET protocol = ${protocol} WHERE user_id = ${userId} AND prefix = ${prefix}`,
  saveOAuth: async (userId: string, prefix: string, oauth: string) =>
    await sql`UPDATE cg_connection SET oauth = ${oauth}, updated_at = ${Date.now()} WHERE user_id = ${userId} AND prefix = ${prefix}`,
  saveTools: async (userId: string, prefix: string, tools: string, instructions: string | null) =>
    await sql`
    UPDATE cg_connection SET tools = ${tools}, instructions = ${instructions}, error = NULL, updated_at = ${Date.now()}
    WHERE user_id = ${userId} AND prefix = ${prefix}`,
  remove: async (userId: string, prefix: string) =>
    await sql`DELETE FROM cg_connection WHERE user_id = ${userId} AND prefix = ${prefix}`,
  pendingAdd: async (state: string, userId: string, prefix: string, url: string, oauth: string, redirect: string) =>
    await sql`
    INSERT INTO cg_pending_login (state, user_id, prefix, url, oauth, redirect, created_at)
    VALUES (${state}, ${userId}, ${prefix}, ${url}, ${oauth}, ${redirect}, ${Date.now()})`,
  pendingGet: async (state: string): Promise<Pick<PendingRow, 'user_id' | 'redirect' | 'created_at'> | undefined> =>
    (await sql<PendingRow[]>`SELECT user_id, redirect, created_at FROM cg_pending_login WHERE state = ${state}`)[0],
  // Only the user who started the sign-in can use it up (someone else opening the link can't cancel it).
  pendingTake: async (userId: string, state: string): Promise<PendingRow | undefined> =>
    (
      await sql<PendingRow[]>`DELETE FROM cg_pending_login WHERE state = ${state} AND user_id = ${userId} RETURNING *`
    )[0],
  pendingExpire: async () => await sql`DELETE FROM cg_pending_login WHERE created_at < ${Date.now() - signInWindow}`,
}

export async function listConnections(userId: string) {
  return (await rows.list(userId)).map((row) => ({
    prefix: row.prefix,
    url: row.url,
    error: row.error,
    instructions: row.instructions,
    protocol: row.protocol,
    tools: JSON.parse(row.tools),
    updatedAt: Number(row.updated_at),
  }))
}

async function openClient(url: string, login: Login) {
  const client = new Client(info, { versionNegotiation: { mode: 'auto' } })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    authProvider: login,
    fetch: remoteFetch,
    requestInit: { headers: login.data.headers ?? {} },
  })
  await client.connect(transport, { timeout: 15000 })
  return client
}
async function fetchTools(client: Client) {
  const tools: Tool[] = []
  let cursor: string | undefined
  if (client.getServerCapabilities()?.tools)
    do {
      const page = await client.listTools({ cursor }, { timeout: 15000 })
      tools.push(...page.tools)
      cursor = page.nextCursor
    } while (cursor)
  return tools
}
async function saveConnection(
  userId: string,
  prefix: string,
  url: string,
  oauth: LoginData,
  tools: Tool[],
  instructions: string | undefined,
  error: string | null = null,
) {
  return rows.upsert(userId, prefix, url, await seal(oauth), JSON.stringify(tools), instructions ?? null, error)
}
// Remember which MCP version the server negotiated, so the page can show it.
function noteProtocol(userId: string, prefix: string, client: Client) {
  return rows.saveProtocol(userId, prefix, client.getNegotiatedProtocolVersion() ?? null)
}

// Start connecting a server. Returns { redirect } when the user must sign in there,
// or { connected } when no sign-in is needed.
// How long a started sign-in stays valid. Long enough for "the AI shows you a link".
const signInWindow = 30 * 60_000

export async function connect(
  userId: string,
  prefix: string,
  rawUrl: string,
  clientId?: string,
  headers?: Record<string, string>,
) {
  if (!prefixPattern.test(prefix)) throw Error('Name: lowercase letters, digits and dashes.')
  if (await rows.get(userId, prefix)) throw Error('That name is already connected.')
  const url = checkUrl(rawUrl).href
  const login = new Login({
    ...(clientId && { client: { client_id: clientId } }),
    ...(headers && Object.keys(headers).length && { headers: checkHeaders(headers) }),
  })
  return await tryConnect(userId, prefix, url, login)
}

// Connect with these settings: saved when the server answers, or a pending sign-in when it
// asks for one (the settings come along and are saved when the sign-in finishes).
async function tryConnect(userId: string, prefix: string, url: string, login: Login, before?: () => Promise<void>) {
  try {
    const client = await openClient(url, login)
    try {
      const tools = await fetchTools(client)
      await before?.()
      await saveConnection(userId, prefix, url, login.data, tools, client.getInstructions())
      await noteProtocol(userId, prefix, client)
    } finally {
      await client.close()
    }
    return { connected: prefix }
  } catch (e) {
    if (!login.redirect) throw e
    await before?.()
    await rows.pendingExpire()
    await rows.pendingAdd(login.state(), userId, prefix, url, await seal(login.data), String(login.redirect))
    return { redirect: login.redirect, state: login.state() }
  }
}

// OAuth redirect back from the downstream server.
export async function finishConnect(userId: string, state: string | null, code: string | null, iss: string | null) {
  const pending = await rows.pendingTake(userId, String(state ?? ''))
  if (!pending || pending.user_id !== userId || Date.now() - Number(pending.created_at) > signInWindow) {
    throw Error('Invalid or expired sign-in. Connect again.')
  }
  const login = new Login(await open<LoginData>(pending.oauth))
  const transport = new StreamableHTTPClientTransport(new URL(pending.url), { authProvider: login, fetch: remoteFetch })
  // The callback query may lack code or iss; the SDK gets them as they came (null) and rejects a missing code itself.
  await transport.finishAuth(code as string, iss as string | undefined)
  const client = await openClient(pending.url, login)
  try {
    await saveConnection(
      userId,
      pending.prefix,
      pending.url,
      login.data,
      await fetchTools(client),
      client.getInstructions(),
    )
    await noteProtocol(userId, pending.prefix, client)
  } finally {
    await client.close()
  }
  return pending.prefix
}

// The server's sign-in page for a pending sign-in, only for the user who started it:
// the browser must be signed in to Callgeist as that user, so a link sent to someone
// else cannot attach their account at the server to the sender's Callgeist account.
export async function signInRedirect(userId: string, state: string | null) {
  const pending = await rows.pendingGet(String(state ?? ''))
  if (
    !pending ||
    pending.user_id !== userId ||
    !pending.redirect ||
    Date.now() - Number(pending.created_at) > signInWindow
  )
    return null
  return pending.redirect
}

// Extra headers for servers that take an API key instead of a sign-in. Names a browser
// would refuse to send, or that the transport sets itself, are not allowed.
const reservedHeaders =
  /^(host|content-length|content-type|accept|connection|cookie|mcp-protocol-version|mcp-session-id|transfer-encoding)$/i
function checkHeaders(headers: Record<string, string>) {
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name)) throw Error('Header name not allowed: ' + name)
    if (reservedHeaders.test(name)) throw Error(name + ' is set by Callgeist and cannot be changed.')
    if (/[\r\n]/.test(value) || value.length > 4096) throw Error('Header value not allowed for ' + name)
  }
  return headers
}

// The settings of one server for the Edit dialog. Header values never leave the server.
export async function serverSettings(userId: string, prefix: string) {
  const row = await rows.get(userId, prefix)
  if (!row) throw Error('Unknown server: ' + prefix)
  const data = await open<LoginData>(row.oauth)
  return { name: row.prefix, url: row.url, headers: Object.keys(data.headers ?? {}), signedIn: Boolean(data.tokens) }
}

export interface ServerChange {
  name?: string
  url?: string
  headers?: Record<string, string | null> // a value sets the header, null removes it
  signIn?: boolean // sign in at the server again
  keepHeaders?: boolean // keep the headers when the URL moves to another site (the website only)
}
// Change a server: rename it (its tool names and the apps that use them follow), point it at
// another URL, set or remove headers, or sign in again. Nothing changes when the server
// doesn't answer with the new settings.
export async function editServer(userId: string, prefix: string, change: ServerChange) {
  const row = await rows.get(userId, prefix)
  if (!row) throw Error('Unknown server: ' + prefix)
  const name = (change.name ?? prefix).trim().toLowerCase() || prefix
  if (name !== prefix) {
    if (!prefixPattern.test(name)) throw Error('Name: lowercase letters, digits and dashes.')
    if (await rows.get(userId, name)) throw Error('That name is already used.')
  }
  const url = change.url ? checkUrl(change.url).href : row.url
  let data = await open<LoginData>(row.oauth)
  if (change.headers) {
    const headers = { ...data.headers }
    for (const [key, value] of Object.entries(change.headers))
      if (value === null) delete headers[key]
      else headers[key] = value
    data.headers = Object.keys(headers).length ? checkHeaders(headers) : undefined
  }
  // Another server, or a fresh sign-in: start over, keeping only the headers. Headers (API keys)
  // go to another site only when the user asked for it on the website, never on the AI's word.
  const otherSite = new URL(url).origin !== new URL(row.url).origin
  if (url !== row.url || change.signIn) data = { headers: otherSite && !change.keepHeaders ? undefined : data.headers }
  const rename = async () => {
    if (name !== prefix) await renameServer(userId, prefix, name)
  }
  if (url === row.url && !change.signIn && !change.headers) {
    await rename()
    return { connected: name }
  }
  try {
    return await tryConnect(userId, name, url, new Login(data), rename)
  } catch (e) {
    throw Error(`${url} didn't accept these settings, so nothing was changed. ${e instanceof Error ? e.message : e}`, {
      cause: e,
    })
  }
}

// A new name for a server: its tools are now name__tool, so saved apps that call them are updated.
async function renameServer(userId: string, from: string, to: string) {
  const uses = new RegExp(`(?<![A-Za-z0-9_-])${from}__`, 'g')
  await sql.begin(async (tx) => {
    await tx`UPDATE cg_connection SET prefix = ${to} WHERE user_id = ${userId} AND prefix = ${from}`
    for (const app of await tx<
      { id: string; definition: string }[]
    >`SELECT id, definition FROM cg_app WHERE user_id = ${userId}`) {
      const updated = app.definition.replace(uses, `${to}__`)
      if (updated !== app.definition)
        await tx`UPDATE cg_app SET definition = ${updated} WHERE user_id = ${userId} AND id = ${app.id}`
    }
  })
}

export async function disconnect(userId: string, prefix: string) {
  await rows.remove(userId, prefix)
}

// Run fn(client) against one of the user's servers, persisting refreshed tokens.
async function withServer<T>(userId: string, prefix: string, fn: (client: Client, row: ConnectionRow) => Promise<T>) {
  const row = await rows.get(userId, prefix)
  if (!row) throw Error('Unknown server: ' + prefix)
  const login: Login = new Login(await open<LoginData>(row.oauth), async () =>
    rows.saveOAuth(userId, prefix, await seal(login.data)),
  )
  let client: Client
  try {
    client = await openClient(row.url, login)
  } catch (e) {
    if (login.redirect) throw Error(`Sign-in for ${prefix} expired. Reconnect it in Callgeist.`, { cause: e })
    throw e
  }
  await noteProtocol(userId, prefix, client)
  try {
    return await fn(client, row)
  } finally {
    await client.close()
  }
}

// Open live clients for several of the user's servers at once (for resources and skills).
// Servers that fail are reported in `errors` instead of failing the whole request.
export async function openClients(userId: string, prefixes?: string[]) {
  const clients = new Map<string, Client>(),
    errors: Record<string, string> = {}
  await Promise.all(
    (await rows.list(userId))
      .filter((row) => !prefixes || prefixes.includes(row.prefix))
      .map(async (row) => {
        const login: Login = new Login(await open<LoginData>(row.oauth), async () =>
          rows.saveOAuth(userId, row.prefix, await seal(login.data)),
        )
        try {
          const client = await openClient(row.url, login)
          await noteProtocol(userId, row.prefix, client)
          clients.set(row.prefix, client)
        } catch (e) {
          errors[row.prefix] = login.redirect
            ? 'Sign-in expired. Reconnect it.'
            : e instanceof Error
              ? e.message
              : String(e)
        }
      }),
  )
  return { clients, errors, close: () => Promise.allSettled([...clients.values()].map((c) => c.close())) }
}

export function callTool(userId: string, prefix: string, name: string, args?: Record<string, unknown>) {
  return withServer(userId, prefix, (client) => client.callTool({ name, arguments: args ?? {} }, { timeout: 120_000 }))
}

export async function refreshTools(userId: string, prefix: string) {
  return withServer(userId, prefix, async (client) => {
    const tools = await fetchTools(client)
    await rows.saveTools(userId, prefix, JSON.stringify(tools), client.getInstructions() ?? null)
    return tools
  })
}
