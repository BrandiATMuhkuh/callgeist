// Setup: the AI adds and removes the user's servers (e.g. moving them from local configs).
import { inputRequired, inputResponse, CLIENT_CAPABILITIES_META_KEY } from '@modelcontextprotocol/server'
import type { ClientCapabilities, ServerContext } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { baseURL } from '../../auth/auth.ts'
import { iconLink } from '../../icon-link.ts'
import { connect, disconnect, editServer } from '../../servers/downstream.ts'
import { listConnections } from '../../servers/store.ts'
import { readState, signState } from '../request-state.ts'
import { failure, text } from '../result.ts'
import { serversUri } from '../views.ts'
import { modelOnly, toInputSchema } from './define.ts'

// What the setup tools take; each schema checks the fields of its own tool.
interface SetupInput {
  url?: string
  name?: string
  new_name?: string
}
export const setupSchemas: Record<string, z.ZodType<SetupInput>> = {
  add_server: z.strictObject({
    url: z.string().url().describe("The server's remote MCP URL (https)."),
    name: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,30}$/)
      .optional()
      .describe('Short lowercase name; tools appear as <name>__<tool>. Defaults to a name from the URL.'),
  }),
  list_servers: z.strictObject({}),
  remove_server: z.strictObject({ name: z.string().min(1) }),
  update_server: z.strictObject({
    name: z.string().min(1).describe('The server to change.'),
    new_name: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,30}$/)
      .optional()
      .describe('Rename it; its tools become <new_name>__<tool> and saved apps are updated.'),
    url: z.string().url().optional().describe('Point it at another remote MCP URL (https).'),
  }),
}
const setupDescriptions: Record<string, string> = {
  add_server:
    'Add a remote MCP server to Callgeist, so its tools are reachable through Callgeist (search_tools, call_tool) and from apps, in every AI the user connects. ' +
    'To move servers the user already uses: read their local MCP configs (Claude Code ~/.claude.json and project .mcp.json, Codex ~/.codex/config.toml, ' +
    'Cursor ~/.cursor/mcp.json, Claude Desktop claude_desktop_config.json) and add each remote https server, including URLs passed to mcp-remote. ' +
    'Pass only the URL and a name: never headers, tokens or API keys. Local command (stdio) servers cannot be added; tell the user. ' +
    'If the result has signInUrl, show it to the user to open in their browser (valid 30 minutes), then call list_servers to confirm. ' +
    'Once a moved server works here, offer to remove it from the local config so Callgeist is the only MCP server, and ask before editing any file.',
  list_servers: 'List the MCP servers connected to Callgeist, with their status and tool count.',
  update_server:
    'Rename a connected server or point it at another URL. Headers and API keys are set by the user in Callgeist (Connections → Edit), never here; a URL on another site drops them. ' +
    'If the result has signInUrl, show it to the user to open in their browser.',
  remove_server:
    'Disconnect a server from Callgeist and delete its stored sign-in. Apps that use it stop working. Confirm with the user first.',
}
export const setupTools = Object.entries(setupSchemas).map(([name, schema]) => ({
  name,
  description: setupDescriptions[name],
  inputSchema: toInputSchema(schema),
  ...(!['remove_server', 'update_server'].includes(name) && { _meta: { ui: { resourceUri: serversUri } } }),
  ...(modelOnly.has(name) && { _meta: { ui: { visibility: ['model'] } } }),
  annotations:
    name === 'list_servers'
      ? { readOnlyHint: true }
      : name === 'remove_server'
        ? { destructiveHint: true }
        : { openWorldHint: true },
}))
// clientCapabilities: where 2025-era clients' capabilities are, when the envelope has none.
export async function handleSetup(
  userId: string,
  name: string,
  args: unknown,
  ctx: ServerContext & { clientCapabilities?: ClientCapabilities },
) {
  const input = setupSchemas[name].parse(args ?? {})
  const connections = await listConnections(userId)
  // Results carry structuredContent for the Servers app, and the same as text for the AI.
  const reply = (value: Record<string, unknown>) => ({ ...text(value), structuredContent: { base: baseURL, ...value } })
  if (name === 'list_servers')
    return reply({
      servers: connections.map((c) => ({
        name: c.prefix,
        url: c.url,
        icon: iconLink(baseURL, c.url),
        status: c.error ? 'not working: ' + c.error : 'connected',
        tools: c.tools.length,
      })),
    })
  if (name === 'update_server') {
    if (!connections.some((c) => c.prefix === input.name)) return failure('No server named ' + input.name)
    const result = await editServer(userId, input.name!, { name: input.new_name, url: input.url })
    if ('redirect' in result && result.redirect)
      return text({
        signInUrl: baseURL + '/connections/sign-in?' + new URLSearchParams({ state: String(result.state) }),
        note: 'The server wants a sign-in. The user opens signInUrl (valid 30 minutes); then call list_servers.',
      })
    return text({ updated: 'connected' in result ? result.connected : input.name })
  }
  if (name === 'remove_server') {
    if (!input.name || !connections.some((c) => c.prefix === input.name))
      return failure('No server named ' + input.name)
    await disconnect(userId, input.name)
    return text({ removed: input.name })
  }
  const url = new URL(input.url ?? '')
  // Back from a sign-in prompt: report what happened instead of starting again.
  const waiting = readState(ctx?.mcpReq?.requestState?.() ?? ctx?.mcpReq?.requestState, userId)
  if (waiting) {
    const done = connections.find((c) => c.prefix === waiting.name)
    if (done)
      return reply({
        status: 'connected',
        name: done.prefix,
        url: done.url,
        note: 'Its tools are now available through search_tools and call_tool.',
      })
    const answer = inputResponse(ctx.mcpReq.inputResponses, 'signin')
    return reply({
      status: 'sign-in needed',
      name: waiting.name,
      url: waiting.url,
      signInUrl: waiting.signInUrl,
      note:
        (answer.kind === 'elicit' && answer.action === 'accept'
          ? 'The sign-in has not finished yet. '
          : 'The sign-in was not completed. ') +
        'The user can still sign in with signInUrl (valid 30 minutes); then call list_servers.',
    })
  }
  const clean = (u: string) => u.replace(/\/$/, '')
  const same = connections.find((c) => clean(c.url) === clean(url.origin + url.pathname))
  if (same) return reply({ status: 'already connected', name: same.prefix, url: same.url })
  const base =
    input.name ??
    ((url.hostname.split('.').at(-2) ?? 'server')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 28) ||
      'server')
  let prefix = base
  for (let i = 2; connections.some((c) => c.prefix === prefix); i++) prefix = base + '-' + i
  const result = await connect(userId, prefix, url.href)
  if (result.connected)
    return reply({
      status: 'connected',
      name: prefix,
      url: url.href,
      note: 'Its tools are now available through search_tools and call_tool.',
    })
  const signInUrl = baseURL + '/connections/sign-in?' + new URLSearchParams({ state: String(result.state) })
  // Clients that can open URLs for the user (URL elicitation) show a sign-in prompt and
  // call again when it is done; others get the link in the result.
  // RequestMetaEnvelope names no keys yet, so say which one is read here.
  const envelope: { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities } | undefined = ctx?.mcpReq?.envelope
  const caps = envelope?.[CLIENT_CAPABILITIES_META_KEY] ?? ctx?.clientCapabilities
  if (caps?.elicitation?.url)
    return inputRequired({
      inputRequests: {
        signin: inputRequired.elicitUrl({
          url: signInUrl,
          message: `Sign in to ${url.hostname} to connect it to Callgeist.`,
        }),
      },
      requestState: signState({
        user: userId,
        name: prefix,
        url: url.href,
        signInUrl,
        until: Date.now() + 30 * 60_000,
      }),
    })
  return reply({
    status: 'sign-in needed',
    name: prefix,
    url: url.href,
    signInUrl,
    note: 'The user signs in with the Sign in button in the Servers app, or by opening signInUrl in a browser where they are logged in to Callgeist. Then call list_servers.',
  })
}
