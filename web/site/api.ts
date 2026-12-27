// Requests to Callgeist: JSON posts, and Callgeist's own MCP tools through /call.
import type { CallToolRequestParams, CallToolResult, TextContent } from '@modelcontextprotocol/client'

export async function post<T = unknown>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error ?? data.message ?? response.statusText)
  return data
}

export async function call(params: CallToolRequestParams): Promise<CallToolResult> {
  const response = await fetch('/call', { method: 'POST', body: JSON.stringify(params) })
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
// Callgeist's own tools answer with one text block (JSON, or the error message).
export async function tool(name: string, args: Record<string, unknown> = {}) {
  const result = await call({ name, arguments: args })
  if (result.isError) throw Error((result.content?.[0] as TextContent | undefined)?.text ?? 'Failed')
  return result
}
