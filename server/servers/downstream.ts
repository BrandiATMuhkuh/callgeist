// Per-user downstream MCP servers. Every operation opens a short-lived client,
// does its work and closes it again; OAuth state lives (encrypted) in SQLite.
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { seal, open } from '../db.ts'
import { remoteFetch } from './fetch.ts'
import { checkUrl } from './urls.ts'
import { checkHeaders } from './headers.ts'
import { Login, type LoginData } from './login.ts'
import { openClient, fetchTools, noteProtocol, withServer } from './clients.ts'
import { rows, saveConnection, renameServer, signInWindow } from './store.ts'

export const prefixPattern = /^[a-z0-9][a-z0-9-]{0,30}$/

// Start connecting a server. Returns { redirect } when the user must sign in there,
// or { connected } when no sign-in is needed.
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

export async function disconnect(userId: string, prefix: string) {
  await rows.remove(userId, prefix)
}

export async function refreshTools(userId: string, prefix: string) {
  return withServer(userId, prefix, async (client) => {
    const tools = await fetchTools(client)
    await rows.saveTools(userId, prefix, JSON.stringify(tools), client.getInstructions() ?? null)
    return tools
  })
}
