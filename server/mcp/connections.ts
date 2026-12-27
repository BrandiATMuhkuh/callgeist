// The user's connected servers as one request sees them: their tools under <server>__<tool>
// names, and what each tool says about its MCP App.
import type { Tool } from '@modelcontextprotocol/server'
import type { listConnections } from '../servers/store.ts'

export type Connection = Awaited<ReturnType<typeof listConnections>>[number]
// Who is asking and what they have connected, loaded once per request.
export interface Session {
  userId: string
  connections: Connection[]
}

// What a proxied tool says about its MCP App (_meta.ui, MCP Apps 2026).
export const uiOf = (tool: Tool) => tool._meta?.ui as { resourceUri?: string; visibility?: string[] } | undefined
// Tools only the app may call (visibility without 'model') stay out of the AI's search.
export const forModel = (tool: Tool) => uiOf(tool)?.visibility?.includes('model') ?? true

// An app's display name: the tool's title, or its name without the server prefix.
export const appTitle = (tool: Tool) =>
  tool.title ?? tool.annotations?.title ?? tool.name.slice(tool.name.indexOf('__') + 2)
export function proxiedTools(connections: Connection[]): Tool[] {
  return connections.flatMap((c) => c.tools.map((tool: Tool) => ({ ...tool, name: c.prefix + '__' + tool.name })))
}
