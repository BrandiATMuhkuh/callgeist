// Shared by the tool definitions: JSON schemas from zod, and which tools an app may not call.
import { z } from 'zod'
import type { Tool } from '@modelcontextprotocol/server'

// z.toJSONSchema can't tell that an object schema gives type: 'object', which Tool needs.
export const toInputSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input' }) as Tool['inputSchema']
// Tools an app page must not call through its host (an app could change or delete apps).
// Hosts refuse an app's call to a tool whose visibility leaves out 'app'.
export const modelOnly = new Set(['update_app', 'delete_app', 'update_server'])
