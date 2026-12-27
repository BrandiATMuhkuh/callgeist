// search_tools: finds the tools of the user's connected servers, their apps, and saved apps.
import type { Tool } from '@modelcontextprotocol/server'
import { appRows, type AppDefinition } from '../app-store.ts'
import { appTitle, forModel, proxiedTools, uiOf, type Session } from '../connections.ts'
import { text } from '../result.ts'

export const searchTool: Tool = {
  name: 'search_tools',
  description:
    'Search every tool behind Callgeist, including servers connected after this chat started. ' +
    'Returns names, descriptions and input schemas; run a result with call_tool. An empty query lists all names. ' +
    "Apps are found too: results with app: true are a server's app (show it with open_app { name, arguments }), " +
    'and saved apps matching the query come under apps (open_app { id }).',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } },
  },
}

export async function search({ userId, connections }: Session, args?: Record<string, unknown>) {
  const all = proxiedTools(connections).filter(forModel)
  const words = String(args?.query ?? '')
    .toLowerCase()
    .split(/[\s_]+/)
    .filter(Boolean)
  if (!words.length) return text({ tools: all.map((t) => t.name) })
  const limit = Math.min(Number(args?.limit) || 10, 50)
  const hits = all
    .map((tool) => {
      const n = tool.name.toLowerCase(),
        d = (tool.description ?? '').toLowerCase()
      return { tool, score: words.reduce((s, w) => s + (n.includes(w) ? 3 : 0) + (d.includes(w) ? 1 : 0), 0) }
    })
    .filter((h) => h.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
  // Saved apps whose title matches, so "show my sales app" finds them as well.
  const apps = (await appRows.list(userId))
    .map((r) => ({ id: r.id, title: (JSON.parse(r.definition) as AppDefinition).title }))
    .filter((a) => words.some((w) => a.title.toLowerCase().includes(w)))
  return text({
    tools: hits.map(({ tool }) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(uiOf(tool)?.resourceUri && { app: true, title: appTitle(tool) }),
    })),
    ...(apps.length && { apps }),
  })
}
