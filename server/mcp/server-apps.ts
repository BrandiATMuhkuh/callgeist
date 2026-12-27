// MCP Apps of connected servers: open_app with the tool's name runs it and shows Callgeist's
// viewer, which loads the server's ui:// page into a nested frame and hosts it (server-app.ts).
import type { Tool } from '@modelcontextprotocol/server'
import { openClients } from '../servers/clients.ts'
import { appTitle, forModel, proxiedTools, uiOf, type Connection, type Session } from './connections.ts'
import { wrap } from './resources.ts'
import { errorText, failure } from './result.ts'
import { invoke } from './tools/call.ts'

// App-only: a server app shown by open_app reads its server's resources through this,
// since hosts like ChatGPT let the view read only its own resource.
export const readToolResourceTool: Tool = {
  name: 'read_tool_resource',
  description: "Read a connected server's resource for its app shown by open_app.",
  inputSchema: {
    type: 'object',
    properties: { prefix: { type: 'string' }, uri: { type: 'string' } },
    required: ['prefix', 'uri'],
  },
  _meta: { ui: { visibility: ['app'] } },
}
// The page and details of a server app, for the viewer when the host drops the result's
// _meta (Claude passes only content and structuredContent to the view).
export const getServerAppTool: Tool = {
  name: 'get_server_app',
  description: "A connected server's app page, for open_app's viewer.",
  inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  _meta: { ui: { visibility: ['app'] } },
}

// Tools of connected servers that come with an app (MCP Apps), shown with open_app.
export const serverApps = (connections: Connection[]) =>
  proxiedTools(connections).filter((t) => forModel(t) && uiOf(t)?.resourceUri)

// A connected server's resource, for a server app in the viewer (read_tool_resource, open_app).
async function readServerPage(userId: string, prefix: string, uri: string) {
  const live = await openClients(userId, [prefix])
  try {
    const client = live.clients.get(prefix)
    if (!client) throw Error(prefix + ' is not connected')
    return await client.readResource({ uri })
  } finally {
    await live.close()
  }
}

// A connected server's app: the tool with a ui:// page, and the page itself
// (hosts like ChatGPT let a view read only its own resource).
async function serverApp({ userId, connections }: Session, name: string) {
  const tool = proxiedTools(connections).find((t) => t.name === name)
  const resourceUri = tool && uiOf(tool)?.resourceUri
  if (!tool || !resourceUri) return undefined
  const prefix = name.slice(0, name.indexOf('__'))
  const page = (
    await readServerPage(userId, prefix, resourceUri).catch((e: unknown) => {
      console.log(`[app] ${name}: reading ${resourceUri} failed: ${errorText(e)}`)
      return undefined
    })
  )?.contents[0]
  const html = page && 'text' in page ? page.text : undefined
  console.log(`[app] ${name}: page ${html ? html.length + ' chars' : 'missing'}`)
  return { tool: name, title: appTitle(tool), prefix, uri: wrap(prefix, resourceUri), html }
}

// Run a connected server's app tool (open_app with a name); the result brings the app page for the viewer.
export async function openToolApp(session: Session, args?: Record<string, unknown>) {
  const name = String(args?.name ?? '')
  const tool = proxiedTools(session.connections).find((t) => t.name === name)
  if (!tool || !uiOf(tool)?.resourceUri) return failure(name + ' is not an app. Use call_tool, or list_apps for apps.')
  const result = await invoke(session, name, args?.arguments as Record<string, unknown> | undefined)
  const info = await serverApp(session, name)
  // Also in structuredContent (without the page): some hosts pass the view no _meta.
  const marker = info && { tool: info.tool, title: info.title, prefix: info.prefix, uri: info.uri }
  return {
    ...result,
    structuredContent: {
      ...(result.structuredContent as Record<string, unknown> | undefined),
      'callgeist.com/app': marker,
    },
    _meta: { ...result._meta, 'callgeist.com/app': info },
  }
}

// get_server_app, called by the viewer.
export async function getServerApp(session: Session, args?: Record<string, unknown>) {
  const info = await serverApp(session, String(args?.name ?? '')).catch(() => undefined)
  return info ? { content: [], structuredContent: info } : failure(args?.name + ' is not an app')
}

// read_tool_resource, called by a server app inside the viewer.
export function readToolResource({ userId }: Session, args?: Record<string, unknown>) {
  const { prefix, uri } = (args ?? {}) as { prefix?: string; uri?: string }
  if (!prefix || !uri) return failure('read_tool_resource needs prefix and uri')
  return readServerPage(userId, prefix, uri)
    .then((read) => ({ content: [], structuredContent: { contents: read.contents } }))
    .catch((e: unknown) => failure(errorText(e)))
}
