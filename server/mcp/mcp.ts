// The /mcp endpoint: a fresh, stateless MCP server per request, scoped to the
// signed-in user. Clients get a fixed tool set (search_tools, call_tool, server setup, apps)
// that reaches every tool of the user's connected servers; the explorer page
// additionally lists the proxied tools themselves.
import { Server, createMcpHandler } from '@modelcontextprotocol/server'
import type { Client } from '@modelcontextprotocol/client'
import { baseURL } from '../auth/auth.ts'
import { skill, skillFile } from '../public.ts'
import { listConnections } from '../servers/store.ts'
import { proxiedTools, type Session } from './connections.ts'
import { withLiveSources } from './live-sources.ts'
import { registerResources, extensions } from './resources.ts'
import { errorText, failure } from './result.ts'
import { getServerApp, getServerAppTool, readToolResource, readToolResourceTool } from './server-apps.ts'
import { appSchemas, appTools, handleApp } from './tools/apps.ts'
import { callToolTool, invoke } from './tools/call.ts'
import { modelOnly } from './tools/define.ts'
import { search, searchTool } from './tools/search.ts'
import { handleSetup, setupSchemas, setupTools } from './tools/servers.ts'
import { serversEntry, viewerEntry } from './views.ts'

// Clients that show an icon for the server (connector lists) read it from here.
const info = {
  name: 'callgeist',
  title: 'Callgeist',
  version: '0.1.0',
  websiteUrl: baseURL,
  icons: [
    { src: baseURL + '/icons/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] },
    { src: baseURL + '/icons/icon-180.png', mimeType: 'image/png', sizes: ['180x180'] },
    { src: baseURL + '/icons/icon-32.png', mimeType: 'image/png', sizes: ['32x32'] },
  ],
}

// '2026-07-28 · stateless' or '2025-11-25 · session (fallback)'; empty until first use.
function protocolLabel(version: string | null) {
  if (!version) return 'MCP version not checked yet'
  return 'MCP ' + version + (version >= '2026-07-28' ? ' · stateless' : ' · session (fallback)')
}

export async function buildServer(userId: string, { explorer = false } = {}) {
  const connections = await listConnections(userId)
  const session: Session = { userId, connections }
  const instructions = [
    "Callgeist gives access to every tool of the user's connected MCP servers. " +
      'Find tools with search_tools (names look like <server>__<tool>, with their input schemas), then run them with call_tool. ' +
      'Add, list and remove servers with add_server, list_servers and remove_server. When the user wants to move their existing MCP servers to Callgeist, read their local MCP configs and use add_server. ' +
      'The full guide is the skill skill://callgeist/SKILL.md (also ' +
      baseURL +
      '/skills/callgeist/SKILL.md).',
    ...connections.filter((c) => c.instructions).map((c) => `## ${c.prefix}\n${c.instructions}`),
  ].join('\n\n')
  const server = new Server(info, {
    capabilities: { tools: { listChanged: true }, resources: {}, extensions },
    instructions,
  })

  server.setRequestHandler('tools/list', async () => ({
    // Same discovery block the local explorer reads: one entry per connected server.
    _meta: {
      'callgeist.com/discovery': {
        providers: Object.fromEntries(
          connections.map((c) => [c.prefix, { url: c.url, version: protocolLabel(c.protocol) }]),
        ),
        failures: Object.fromEntries(connections.filter((c) => c.error).map((c) => [c.prefix, c.error])),
      },
    },
    tools: [
      searchTool,
      callToolTool,
      readToolResourceTool,
      getServerAppTool,
      ...setupTools,
      ...appTools,
      ...(explorer ? proxiedTools(connections) : []),
    ],
  }))
  server.setRequestHandler('tools/call', async ({ params }, ctx) => {
    const { name, arguments: args } = params
    if (name === searchTool.name) return search(session, args)
    if (name === getServerAppTool.name) return getServerApp(session, args)
    if (name === readToolResourceTool.name) return readToolResource(session, args)
    if (name === callToolTool.name) {
      if (typeof args?.name !== 'string') return failure('call_tool needs a tool name')
      // Not the model-only tools: call_tool is open to app pages too.
      if (modelOnly.has(args.name)) return failure(args.name + ' is called directly, not through call_tool')
      if (appSchemas[args.name])
        return handleApp(session, args.name, args.arguments).catch((e: unknown) => failure(errorText(e)))
      // Passed through as given; the target tool checks its arguments.
      return invoke(session, args.name, args.arguments as Record<string, unknown> | undefined)
    }
    if (appSchemas[name]) return handleApp(session, name, args).catch((e: unknown) => failure(errorText(e)))
    if (setupSchemas[name])
      return handleSetup(userId, name, args, ctx).catch((e: unknown) => failure(name + ': ' + errorText(e)))
    return invoke(session, name, args)
  })
  const sources = new Map<string, Client>()
  const scoped = withLiveSources(server, userId, sources)
  registerResources(scoped, sources, () => true, [viewerEntry(session), serversEntry], { skill, file: skillFile })
  return server
}

// Stateless HTTP handler (2026-07-28, with stateless fallback for 2025-era clients).
export const mcpHandler = createMcpHandler((ctx) => {
  const userId = ctx.authInfo?.extra?.userId
  if (!userId || typeof userId !== 'string') throw Error('Missing user')
  return buildServer(userId, { explorer: ctx.authInfo?.extra?.explorer === true })
})
