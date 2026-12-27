// Small builders for tool results.
import type { CallToolResult } from '@modelcontextprotocol/server'

export const text = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
})
export const failure = (message: string): CallToolResult => ({ ...text(message), isError: true })
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
