// Per-user downstream MCP servers. Every operation opens a short-lived client,
// does its work and closes it again; OAuth state lives (encrypted) in SQLite.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { sql, seal, open, randomText } from './db.js'
import { baseURL } from './auth.js'
import { safeFetch, allowLoopback } from './safe-fetch.js'

const info = { name: 'callgeist', version: '0.1.0' }
const callback = baseURL + '/connections/callback'
export const prefixPattern = /^[a-z0-9][a-z0-9-]{0,30}$/

export function checkUrl(value) {
  const url = new URL(value)
  const local = allowLoopback && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.hash || url.search) {
    throw Error('Use a public HTTPS MCP URL without credentials, query or fragment.')
  }
  return url
}
// For URLs the remote server hands us (OAuth endpoints, the sign-in page): HTTPS and no
// embedded credentials, but a query string is normal there (?client_id=…&state=…).
function checkRemote(value) {
  const url = new URL(value)
  const local = allowLoopback && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !local) || url.username || url.password) throw Error('Refusing non-HTTPS or credentialed URL from the remote server.')
  return url
}
// Rotating refresh tokens: share one refresh between parallel calls (see proxy-test).
const refreshes = new Map()
function remoteFetch(input, init) {
  checkRemote(input.url ?? input)
  const send = () => safeFetch(input, init)
  const body = init?.body instanceof URLSearchParams ? init.body : typeof init?.body === 'string' ? new URLSearchParams(init.body) : undefined
  const token = body?.get('grant_type') === 'refresh_token' && body.get('refresh_token')
  if (!token) return send()
  if (!refreshes.has(token)) {
    const pending = send()
    refreshes.set(token, pending)
    pending.finally(() => setTimeout(() => refreshes.delete(token), 60_000)).catch(() => {})
  }
  return refreshes.get(token).then(response => response.clone())
}

// OAuthClientProvider backed by a plain object that the caller persists.
class Login {
  constructor(state, onChange) {
    this.data = state
    this.onChange = onChange
    this.clientMetadata = {
      client_name: 'Callgeist', redirect_uris: [callback], response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none'
    }
  }
  get redirectUrl() { return callback }
  state() { return this.data.nonce ??= randomText(24) }
  clientInformation() { return this.data.client }
  saveClientInformation(client) { this.data.client = client; return this.onChange?.() }
  tokens() { return this.data.tokens }
  saveTokens(tokens) { this.data.tokens = tokens; return this.onChange?.() }
  saveCodeVerifier(verifier) { this.data.verifier = verifier }
  codeVerifier() { return this.data.verifier }
  saveDiscoveryState(state) { this.data.discovery = state }
  discoveryState() { return this.data.discovery }
  redirectToAuthorization(url) { this.redirect = checkRemote(url.href ?? url).href }
  invalidateCredentials(scope) {
    if (scope === 'all' || scope === 'tokens') delete this.data.tokens
    if (scope === 'all' || scope === 'client') delete this.data.client
    if (scope === 'all' || scope === 'verifier') delete this.data.verifier
    if (scope === 'all' || scope === 'discovery') delete this.data.discovery
    return this.onChange?.()
  }
}

// Storage for connections and pending sign-ins. Every query is async (Bun.sql).
const rows = {
  list: async userId => await sql`SELECT * FROM cg_connection WHERE user_id = ${userId} ORDER BY prefix`,
  get: async (userId, prefix) => (await sql`SELECT * FROM cg_connection WHERE user_id = ${userId} AND prefix = ${prefix}`)[0],
  upsert: async (userId, prefix, url, oauth, tools, instructions, error) => await sql`
    INSERT INTO cg_connection (user_id, prefix, url, oauth, tools, instructions, error, updated_at)
    VALUES (${userId}, ${prefix}, ${url}, ${oauth}, ${tools}, ${instructions}, ${error}, ${Date.now()})
    ON CONFLICT (user_id, prefix) DO UPDATE SET url = excluded.url, oauth = excluded.oauth, tools = excluded.tools,
      instructions = excluded.instructions, error = excluded.error, updated_at = excluded.updated_at`,
  saveProtocol: async (userId, prefix, protocol) => await sql`UPDATE cg_connection SET protocol = ${protocol} WHERE user_id = ${userId} AND prefix = ${prefix}`,
  saveOAuth: async (userId, prefix, oauth) => await sql`UPDATE cg_connection SET oauth = ${oauth}, updated_at = ${Date.now()} WHERE user_id = ${userId} AND prefix = ${prefix}`,
  saveTools: async (userId, prefix, tools, instructions) => await sql`
    UPDATE cg_connection SET tools = ${tools}, instructions = ${instructions}, error = NULL, updated_at = ${Date.now()}
    WHERE user_id = ${userId} AND prefix = ${prefix}`,
  remove: async (userId, prefix) => await sql`DELETE FROM cg_connection WHERE user_id = ${userId} AND prefix = ${prefix}`,
  pendingAdd: async (state, userId, prefix, url, oauth, redirect) => await sql`
    INSERT INTO cg_pending_login (state, user_id, prefix, url, oauth, redirect, created_at)
    VALUES (${state}, ${userId}, ${prefix}, ${url}, ${oauth}, ${redirect}, ${Date.now()})`,
  pendingGet: async state => (await sql`SELECT user_id, redirect, created_at FROM cg_pending_login WHERE state = ${state}`)[0],
  pendingTake: async state => (await sql`DELETE FROM cg_pending_login WHERE state = ${state} RETURNING *`)[0],
  pendingExpire: async () => await sql`DELETE FROM cg_pending_login WHERE created_at < ${Date.now() - signInWindow}`
}

export async function listConnections(userId) {
  return (await rows.list(userId)).map(row => ({
    prefix: row.prefix, url: row.url, error: row.error, instructions: row.instructions, protocol: row.protocol,
    tools: JSON.parse(row.tools), updatedAt: Number(row.updated_at)
  }))
}

async function openClient(url, login) {
  const client = new Client(info, { versionNegotiation: { mode: 'auto' } })
  const transport = new StreamableHTTPClientTransport(new URL(url), { authProvider: login, fetch: remoteFetch })
  await client.connect(transport, { timeout: 15000 })
  return client
}
async function fetchTools(client) {
  const tools = []
  let cursor
  if (client.getServerCapabilities()?.tools) do {
    const page = await client.listTools({ cursor }, { timeout: 15000 })
    tools.push(...page.tools)
    cursor = page.nextCursor
  } while (cursor)
  return tools
}
async function saveConnection(userId, prefix, url, oauth, tools, instructions, error = null) {
  return rows.upsert(userId, prefix, url, await seal(oauth), JSON.stringify(tools), instructions ?? null, error)
}
// Remember which MCP version the server negotiated, so the page can show it.
function noteProtocol(userId, prefix, client) {
  return rows.saveProtocol(userId, prefix, client.getNegotiatedProtocolVersion() ?? null)
}

// Start connecting a server. Returns { redirect } when the user must sign in there,
// or { connected } when no sign-in is needed.
// How long a started sign-in stays valid. Long enough for "the AI shows you a link".
const signInWindow = 30 * 60_000

export async function connect(userId, prefix, rawUrl, clientId) {
  if (!prefixPattern.test(prefix)) throw Error('Name: lowercase letters, digits and dashes.')
  if (await rows.get(userId, prefix)) throw Error('That name is already connected.')
  const url = checkUrl(rawUrl).href
  const login = new Login(clientId ? { client: { client_id: clientId } } : {})
  try {
    const client = await openClient(url, login)
    try {
      await saveConnection(userId, prefix, url, login.data, await fetchTools(client), client.getInstructions())
      await noteProtocol(userId, prefix, client)
    } finally { await client.close() }
    return { connected: prefix }
  } catch (e) {
    if (!login.redirect) throw e
    await rows.pendingExpire()
    await rows.pendingAdd(login.state(), userId, prefix, url, await seal(login.data), String(login.redirect))
    return { redirect: login.redirect, state: login.state() }
  }
}

// OAuth redirect back from the downstream server.
export async function finishConnect(userId, state, code, iss) {
  const pending = await rows.pendingTake(String(state ?? ''))
  if (!pending || pending.user_id !== userId || Date.now() - Number(pending.created_at) > signInWindow) {
    throw Error('Invalid or expired sign-in. Connect again.')
  }
  const login = new Login(await open(pending.oauth))
  const transport = new StreamableHTTPClientTransport(new URL(pending.url), { authProvider: login, fetch: remoteFetch })
  await transport.finishAuth(code, iss)
  const client = await openClient(pending.url, login)
  try {
    await saveConnection(userId, pending.prefix, pending.url, login.data, await fetchTools(client), client.getInstructions())
    await noteProtocol(userId, pending.prefix, client)
  } finally { await client.close() }
  return pending.prefix
}

// The server's sign-in page for a pending sign-in, only for the user who started it:
// the browser must be signed in to Callgeist as that user, so a link sent to someone
// else cannot attach their account at the server to the sender's Callgeist account.
export async function signInRedirect(userId, state) {
  const pending = await rows.pendingGet(String(state ?? ''))
  if (!pending || pending.user_id !== userId || !pending.redirect || Date.now() - Number(pending.created_at) > signInWindow) return null
  return pending.redirect
}

export async function disconnect(userId, prefix) {
  await rows.remove(userId, prefix)
}

// Run fn(client) against one of the user's servers, persisting refreshed tokens.
async function withServer(userId, prefix, fn) {
  const row = await rows.get(userId, prefix)
  if (!row) throw Error('Unknown server: ' + prefix)
  const login = new Login(await open(row.oauth), async () => rows.saveOAuth(userId, prefix, await seal(login.data)))
  let client
  try {
    client = await openClient(row.url, login)
  } catch (e) {
    if (login.redirect) throw Error(`Sign-in for ${prefix} expired. Reconnect it in Callgeist.`)
    throw e
  }
  await noteProtocol(userId, prefix, client)
  try { return await fn(client, row) } finally { await client.close() }
}

// Open live clients for several of the user's servers at once (for resources and skills).
// Servers that fail are reported in `errors` instead of failing the whole request.
export async function openClients(userId, prefixes) {
  const clients = new Map(), errors = {}
  await Promise.all((await rows.list(userId)).filter(row => !prefixes || prefixes.includes(row.prefix)).map(async row => {
    const login = new Login(await open(row.oauth), async () => rows.saveOAuth(userId, row.prefix, await seal(login.data)))
    try {
      const client = await openClient(row.url, login)
      await noteProtocol(userId, row.prefix, client)
      clients.set(row.prefix, client)
    }
    catch (e) { errors[row.prefix] = login.redirect ? 'Sign-in expired. Reconnect it.' : e.message }
  }))
  return { clients, errors, close: () => Promise.allSettled([...clients.values()].map(c => c.close())) }
}

export function callTool(userId, prefix, name, args) {
  return withServer(userId, prefix, client => client.callTool({ name, arguments: args ?? {} }, { timeout: 120_000 }))
}

export async function refreshTools(userId, prefix) {
  return withServer(userId, prefix, async (client, row) => {
    const tools = await fetchTools(client)
    await rows.saveTools(userId, prefix, JSON.stringify(tools), client.getInstructions() ?? null)
    return tools
  })
}
