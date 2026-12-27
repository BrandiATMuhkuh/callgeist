// Short-lived MCP clients to the user's servers: open one, do the work, close it again.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Tool } from '@modelcontextprotocol/client'
import { seal, open } from '../db.ts'
import { remoteFetch } from './fetch.ts'
import { Login, type LoginData } from './login.ts'
import { rows, type ConnectionRow } from './store.ts'

const info = { name: 'callgeist', version: '0.1.0' }

export async function openClient(url: string, login: Login) {
  const client = new Client(info, { versionNegotiation: { mode: 'auto' } })
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    authProvider: login,
    fetch: remoteFetch,
    requestInit: { headers: login.data.headers ?? {} },
  })
  await client.connect(transport, { timeout: 15000 })
  return client
}
export async function fetchTools(client: Client) {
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
// Remember which MCP version the server negotiated, so the page can show it.
export function noteProtocol(userId: string, prefix: string, client: Client) {
  return rows.saveProtocol(userId, prefix, client.getNegotiatedProtocolVersion() ?? null)
}

// Run fn(client) against one of the user's servers, persisting refreshed tokens.
export async function withServer<T>(
  userId: string,
  prefix: string,
  fn: (client: Client, row: ConnectionRow) => Promise<T>,
) {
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
