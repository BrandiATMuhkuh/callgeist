// The explorer page's JSON routes: tools, resources and the request trace, over MCP.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { resource } from '../auth/auth.ts'
import { mcpHandler } from '../mcp/mcp.ts'
import { currentUser, signedInPost } from '../http/guards.ts'
import { json, routes, secure } from '../http/respond.ts'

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

export const explorerRoutes = routes({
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
})
