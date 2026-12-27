// call_tool: runs a tool of one of the user's connected servers by its <server>__<tool> name.
import type { Tool } from '@modelcontextprotocol/server'
import { callTool } from '../../servers/clients.ts'
import type { Session } from '../connections.ts'
import { errorText, failure } from '../result.ts'
import { search, searchTool } from './search.ts'

export const callToolTool: Tool = {
  name: 'call_tool',
  description:
    'Call any Callgeist tool by its full name (from search_tools), e.g. linear__list_issues. May have side effects.',
  inputSchema: {
    type: 'object',
    required: ['name'],
    properties: { name: { type: 'string' }, arguments: { type: 'object', additionalProperties: true } },
  },
}

export async function invoke(session: Session, name: string, args?: Record<string, unknown>) {
  if (name === searchTool.name) return search(session, args)
  const split = name.indexOf('__')
  if (split < 1) return failure('Unknown tool ' + name)
  const prefix = name.slice(0, split)
  try {
    return await callTool(session.userId, prefix, name.slice(split + 2), args)
  } catch (e) {
    return failure(name + ': ' + errorText(e))
  }
}
