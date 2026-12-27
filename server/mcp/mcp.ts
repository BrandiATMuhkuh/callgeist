// The /mcp endpoint: a fresh, stateless MCP server per request, scoped to the
// signed-in user. Clients get a fixed tool set (search_tools, call_tool, server setup, apps)
// that reaches every tool of the user's connected servers; the explorer page
// additionally lists the proxied tools themselves.
import { iconLink } from '../icon-link.ts'
import {
  Server,
  createMcpHandler,
  inputRequired,
  inputResponse,
  CLIENT_CAPABILITIES_META_KEY,
} from '@modelcontextprotocol/server'
import type { CallToolResult, ClientCapabilities, ServerContext, Tool } from '@modelcontextprotocol/server'
import type { Client } from '@modelcontextprotocol/client'
import { z } from 'zod'
import { sql } from '../db.ts'
import { listConnections, callTool, openClients, connect, disconnect, editServer } from '../servers/downstream.ts'
import { baseURL } from '../auth/auth.ts'
import { skill, skillFile } from '../public.ts'
import { registerResources, extensions, wrap } from './resources.ts'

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
const text = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
})
const failure = (message: string): CallToolResult => ({ ...text(message), isError: true })
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ---- Apps (stored per user) ----
const viewerUri = 'ui://callgeist/apps.html'
const viewerMime = 'text/html;profile=mcp-app'
// Each MCP App is one HTML file with its script bundled inline (iife, so its names
// can't clash with an app's own scripts). Built once per process.
const bundles = new Map<string, Promise<string>>()
function bundle(htmlFile: string, scriptFile: string) {
  let page = bundles.get(htmlFile)
  if (!page)
    bundles.set(
      htmlFile,
      (page = (async () => {
        const built = await Bun.build({
          entrypoints: [new URL(scriptFile, import.meta.url).pathname],
          target: 'browser',
          format: 'iife',
          minify: true,
        })
        if (!built.success) throw Error('Could not bundle ' + scriptFile + ': ' + built.logs.join('\n'))
        return (
          (await Bun.file(new URL(htmlFile, import.meta.url)).text()) +
          '<script>' +
          (await built.outputs[0].text()) +
          '</script>'
        )
      })()),
    )
  return page
}
const viewer = () => bundle('../../web/apps/app.html', '../../web/apps/app-view.ts')
// The Servers app (list, add, sign in, remove) shown with list_servers and add_server.
const serversUri = 'ui://callgeist/servers.html'
const servers = () => bundle('../../web/apps/servers.html', '../../web/apps/servers-view.ts')
const appId = z.uuid()
const title = z.string().trim().min(1).max(100)
const panel = z.strictObject({
  title: title.optional(),
  tool: z.string().min(1),
  arguments: z.record(z.string(), z.json()).optional(),
})
const html = z.string().min(1).max(500_000)
const definition = z
  .strictObject({
    title,
    panels: z.array(panel).max(24).optional().describe('Simple mode: one card per saved tool call.'),
    html: html
      .optional()
      .describe(
        'Custom mode: a self-contained HTML document (inline <style>/<script>, no external URLs). ' +
          'Scripts call `await callgeist.callTool(name, args)` (returns the MCP result; `callgeist.json(result)` parses it). ' +
          'Standard MCP Apps tools/call also works. Any Callgeist tool may be called; credentials stay on the server. ' +
          'Style it with the MCP Apps host variables so it matches Callgeist (light warm ivory, flat, 1px borders): var(--color-background-primary|secondary|tertiary), ' +
          'var(--color-text-primary|secondary|tertiary|success|danger|warning), var(--color-border-primary|secondary), var(--font-sans), var(--font-mono), var(--border-radius-md|lg). ' +
          'They are already set on :root, with the page background and font.',
      ),
    tools: z.array(z.string()).max(64).optional().describe('Optional: tools the HTML uses, for documentation.'),
  })
  .refine((a) => a.panels?.length || a.html, 'Provide panels or html.')
type AppDefinition = z.output<typeof definition>
type App = AppDefinition & { id: string }
// What the app tools take; each schema checks the fields of its own tool.
interface AppInput extends Partial<AppDefinition> {
  id?: string
  index?: number
  name?: string
  arguments?: Record<string, unknown>
}
const appSchemas: Record<string, z.ZodType<AppInput>> = {
  create_app: definition,
  list_apps: z.strictObject({}),
  open_app: z
    .strictObject({
      id: appId.optional(),
      name: z.string().min(3).optional(),
      arguments: z.record(z.string(), z.json()).optional(),
    })
    .refine((v) => Boolean(v.id) !== Boolean(v.name), 'Pass id (a saved app) or name (a server app).'),
  get_app: z.strictObject({ id: appId }),
  update_app: z.strictObject({
    id: appId,
    title: title.optional(),
    panels: z.array(panel).max(24).optional(),
    html: html.optional(),
    tools: z.array(z.string()).max(64).optional(),
  }),
  delete_app: z.strictObject({ id: appId }),
  run_app_panel: z.strictObject({ id: appId, index: z.int().nonnegative() }),
  get_app_html: z.strictObject({ id: appId }),
  call_app_tool: z.strictObject({
    id: appId,
    name: z.string().min(1),
    arguments: z.record(z.string(), z.json()).optional(),
  }),
}
const appDescriptions: Record<string, string> = {
  create_app:
    'Save and display an MCP App that can use any tool in Callgeist: panels (one saved tool call each) or a custom HTML app.',
  list_apps:
    'List apps: saved apps (id) and the apps of connected servers (name, e.g. vercel__get-budget-data). Open either with open_app.',
  open_app:
    "Display an app to the user: a saved app by id, or a connected server's app by name (e.g. vercel__get-budget-data, " +
    "from list_apps or search_tools) with that tool's arguments.",
  get_app: "Read an app's full definition, including its HTML, so it can be edited.",
  update_app: 'Edit an app and display it. Pass only the fields to change; each replaces the saved value.',
  delete_app: 'Delete an app.',
  run_app_panel: 'Run one saved panel.',
  get_app_html: "Load a custom app's HTML.",
  call_app_tool: 'Call any Callgeist tool from inside an app.',
}
// z.toJSONSchema can't tell that an object schema gives type: 'object', which Tool needs.
const toInputSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input' }) as Tool['inputSchema']
const appOnly = new Set(['run_app_panel', 'get_app_html', 'call_app_tool'])
// Tools an app page must not call through its host (an app could change or delete apps).
// Hosts refuse an app's call to a tool whose visibility leaves out 'app'.
const modelOnly = new Set(['update_app', 'delete_app', 'update_server'])
const appTools = Object.entries(appSchemas).map(([name, schema]) => ({
  name,
  description: appDescriptions[name],
  inputSchema: toInputSchema(schema),
  _meta: {
    ui: {
      ...(['create_app', 'open_app', 'update_app'].includes(name) && { resourceUri: viewerUri }),
      ...(appOnly.has(name) && { visibility: ['app'] }),
      ...(modelOnly.has(name) && { visibility: ['model'] }),
    },
  },
}))
interface AppRow {
  id: string
  definition: string
}
const appRows = {
  list: async (userId: string): Promise<AppRow[]> =>
    await sql`SELECT id, definition FROM cg_app WHERE user_id = ${userId}`,
  get: async (userId: string, id: string): Promise<Pick<AppRow, 'definition'> | undefined> =>
    (await sql`SELECT definition FROM cg_app WHERE user_id = ${userId} AND id = ${id}`)[0],
  put: async (userId: string, id: string, definition: string) =>
    await sql`
    INSERT INTO cg_app (user_id, id, definition, updated_at) VALUES (${userId}, ${id}, ${definition}, ${Date.now()})
    ON CONFLICT (user_id, id) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at`,
  remove: async (userId: string, id: string) => await sql`DELETE FROM cg_app WHERE user_id = ${userId} AND id = ${id}`,
}
const summary = ({ html, ...app }: App) => ({ ...app, ...(html && { html: true }) })

// MCP Apps of connected servers: open_app with the tool's name runs it and shows Callgeist's
// viewer, which loads the server's ui:// page into a nested frame and hosts it (server-app.ts).
// What a proxied tool says about its MCP App (_meta.ui, MCP Apps 2026).
const uiOf = (tool: Tool) => tool._meta?.ui as { resourceUri?: string; visibility?: string[] } | undefined
// Tools only the app may call (visibility without 'model') stay out of the AI's search.
const forModel = (tool: Tool) => uiOf(tool)?.visibility?.includes('model') ?? true

// ---- Tools from the user's connected servers ----
const searchTool: Tool = {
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
const callToolTool: Tool = {
  name: 'call_tool',
  description:
    'Call any Callgeist tool by its full name (from search_tools), e.g. linear__list_issues. May have side effects.',
  inputSchema: {
    type: 'object',
    required: ['name'],
    properties: { name: { type: 'string' }, arguments: { type: 'object', additionalProperties: true } },
  },
}

// App-only: a server app shown by open_app reads its server's resources through this,
// since hosts like ChatGPT let the view read only its own resource.
const readToolResourceTool: Tool = {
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
const getServerAppTool: Tool = {
  name: 'get_server_app',
  description: "A connected server's app page, for open_app's viewer.",
  inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  _meta: { ui: { visibility: ['app'] } },
}

// A domain a server may add to the viewer's CSP: https://host[:port], with an optional *. subdomain
// wildcard. Nothing else, so a server can't widen the policy with * or inject directives.
const cspSource = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i

// An app's display name: the tool's title, or its name without the server prefix.
const appTitle = (tool: Tool) => tool.title ?? tool.annotations?.title ?? tool.name.slice(tool.name.indexOf('__') + 2)
type Connection = Awaited<ReturnType<typeof listConnections>>[number]
function proxiedTools(connections: Connection[]): Tool[] {
  return connections.flatMap((c) => c.tools.map((tool: Tool) => ({ ...tool, name: c.prefix + '__' + tool.name })))
}

// ---- Setup: the AI adds and removes the user's servers (e.g. moving them from local configs) ----
// What the setup tools take; each schema checks the fields of its own tool.
interface SetupInput {
  url?: string
  name?: string
  new_name?: string
}
const setupSchemas: Record<string, z.ZodType<SetupInput>> = {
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
const setupTools = Object.entries(setupSchemas).map(([name, schema]) => ({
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

// The state add_server hands the client while it waits for a sign-in (MCP multi
// round-trip requests). It comes back from the client, so it is signed and tied to
// the user and expires with the sign-in.
const stateKey = new TextEncoder().encode('callgeist-request-state:' + process.env.BETTER_AUTH_SECRET)
interface SignInState {
  user: string
  name: string
  url: string
  signInUrl: string
  until: number
}
const signState = (value: SignInState) => {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url')
  return body + '.' + new Bun.CryptoHasher('sha256', stateKey).update(body).digest('base64url')
}
const readState = (token: unknown, userId: string): SignInState | null => {
  const [body, mac] = String(token ?? '').split('.')
  if (!body || mac !== new Bun.CryptoHasher('sha256', stateKey).update(body).digest('base64url')) return null
  const value: SignInState = JSON.parse(Buffer.from(body, 'base64url').toString())
  return value.user === userId && value.until > Date.now() ? value : null
}

// clientCapabilities: where 2025-era clients' capabilities are, when the envelope has none.
async function handleSetup(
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

// '2026-07-28 · stateless' or '2025-11-25 · session (fallback)'; empty until first use.
function protocolLabel(version: string | null) {
  if (!version) return 'MCP version not checked yet'
  return 'MCP ' + version + (version >= '2026-07-28' ? ' · stateless' : ' · session (fallback)')
}

export async function buildServer(userId: string, { explorer = false } = {}) {
  const connections = await listConnections(userId)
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

  // Tools of connected servers that come with an app (MCP Apps), shown with open_app.
  const serverApps = () => proxiedTools(connections).filter((t) => forModel(t) && uiOf(t)?.resourceUri)
  async function search(args?: Record<string, unknown>) {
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

  async function invoke(name: string, args?: Record<string, unknown>) {
    if (name === searchTool.name) return search(args)
    const split = name.indexOf('__')
    if (split < 1) return failure('Unknown tool ' + name)
    const prefix = name.slice(0, split)
    try {
      return await callTool(userId, prefix, name.slice(split + 2), args)
    } catch (e) {
      return failure(name + ': ' + errorText(e))
    }
  }

  // A connected server's app: the tool with a ui:// page, and the page itself
  // (hosts like ChatGPT let a view read only its own resource).
  async function serverApp(name: string) {
    const tool = proxiedTools(connections).find((t) => t.name === name)
    const resourceUri = tool && uiOf(tool)?.resourceUri
    if (!tool || !resourceUri) return undefined
    const prefix = name.slice(0, name.indexOf('__'))
    const page = (
      await readServerPage(prefix, resourceUri).catch((e: unknown) => {
        console.log(`[app] ${name}: reading ${resourceUri} failed: ${errorText(e)}`)
        return undefined
      })
    )?.contents[0]
    const html = page && 'text' in page ? page.text : undefined
    console.log(`[app] ${name}: page ${html ? html.length + ' chars' : 'missing'}`)
    return { tool: name, title: appTitle(tool), prefix, uri: wrap(prefix, resourceUri), html }
  }

  // Run a connected server's app tool (open_app with a name); the result brings the app page for the viewer.
  async function openToolApp(args?: Record<string, unknown>) {
    const name = String(args?.name ?? '')
    const tool = proxiedTools(connections).find((t) => t.name === name)
    if (!tool || !uiOf(tool)?.resourceUri)
      return failure(name + ' is not an app. Use call_tool, or list_apps for apps.')
    const result = await invoke(name, args?.arguments as Record<string, unknown> | undefined)
    const info = await serverApp(name)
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

  // A connected server's resource, for a server app in the viewer (read_tool_resource, open_app).
  async function readServerPage(prefix: string, uri: string) {
    const live = await openClients(userId, [prefix])
    try {
      const client = live.clients.get(prefix)
      if (!client) throw Error(prefix + ' is not connected')
      return await client.readResource({ uri })
    } finally {
      await live.close()
    }
  }

  async function handleApp(name: string, args: unknown) {
    const input = appSchemas[name].parse(args ?? {})
    const load = async (id: string): Promise<App | undefined> => {
      const row = await appRows.get(userId, id)
      return row && { id, ...JSON.parse(row.definition) }
    }
    const save = async (id: string, app: unknown) => {
      const valid = definition.parse(app)
      await appRows.put(userId, id, JSON.stringify(valid))
      return text(summary({ id, ...valid }))
    }
    if (name === 'create_app') return save(crypto.randomUUID(), input)
    if (name === 'list_apps')
      return text(
        (await appRows.list(userId))
          .map((r) => {
            const app: AppDefinition = JSON.parse(r.definition)
            return {
              id: r.id,
              title: app.title,
              tools: app.tools ?? [...new Set((app.panels ?? []).map((p) => p.tool))],
            }
          })
          .sort((a, b) => a.title.localeCompare(b.title))
          .concat(serverApps().map((t) => ({ id: t.name, name: t.name, title: appTitle(t), tools: [t.name] }))),
      )
    if (name === 'open_app' && input.name) return openToolApp({ name: input.name, arguments: input.arguments })
    const app = input.id && (await load(input.id))
    if (!app) return failure('Unknown app')
    const { id, ...current } = app
    if (name === 'open_app') return text(summary(app))
    if (name === 'get_app') return text(app)
    if (name === 'update_app') {
      const { id: _, ...changes } = input
      return save(id, { ...current, ...changes })
    }
    if (name === 'delete_app') {
      await appRows.remove(userId, id)
      return text({ deleted: id })
    }
    if (name === 'get_app_html') return app.html ? text({ id, html: app.html }) : failure('Not a custom HTML app')
    if (name === 'call_app_tool') return invoke(input.name ?? '', input.arguments)
    const p = app.panels?.[input.index ?? -1]
    return p ? invoke(p.tool, p.arguments) : failure('Unknown panel')
  }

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
    if (name === searchTool.name) return search(args)
    if (name === getServerAppTool.name) {
      const info = await serverApp(String(args?.name ?? '')).catch(() => undefined)
      return info ? { content: [], structuredContent: info } : failure(args?.name + ' is not an app')
    }
    if (name === readToolResourceTool.name) {
      const { prefix, uri } = (args ?? {}) as { prefix?: string; uri?: string }
      if (!prefix || !uri) return failure('read_tool_resource needs prefix and uri')
      return readServerPage(prefix, uri)
        .then((read) => ({ content: [], structuredContent: { contents: read.contents } }))
        .catch((e: unknown) => failure(errorText(e)))
    }
    if (name === callToolTool.name) {
      if (typeof args?.name !== 'string') return failure('call_tool needs a tool name')
      // Not the model-only tools: call_tool is open to app pages too.
      if (modelOnly.has(args.name)) return failure(args.name + ' is called directly, not through call_tool')
      if (appSchemas[args.name])
        return handleApp(args.name, args.arguments).catch((e: unknown) => failure(errorText(e)))
      // Passed through as given; the target tool checks its arguments.
      return invoke(args.name, args.arguments as Record<string, unknown> | undefined)
    }
    if (appSchemas[name]) return handleApp(name, args).catch((e: unknown) => failure(errorText(e)))
    if (setupSchemas[name])
      return handleSetup(userId, name, args, ctx).catch((e: unknown) => failure(name + ': ' + errorText(e)))
    return invoke(name, args)
  })
  // Resources and skills: reuse the local proxy's forwarding (resources.js). Its handlers
  // read from `sources`, which is filled with live downstream clients just for the
  // duration of each request and closed again, so the server stays stateless.
  const sources = new Map<string, Client>()
  const prefixOf = (uri: string | undefined) =>
    /^(?:skill:\/\/callgeist|callgeist:\/\/resources|callgeist:\/\/instructions)\/([^/]+)/.exec(uri ?? '')?.[1]
  // A spec request ({ params: { uri } }) or a custom method's parsed params ({ uri }).
  type Scoped = { params?: { uri?: string }; uri?: string } | undefined
  type Handler = (
    request: Scoped,
    ...more: unknown[]
  ) => Promise<{ _meta?: { errors?: Record<string, string> } } | undefined>
  // The overloads can't be forwarded generically, so the same arguments are passed on as they came.
  const forward: { setRequestHandler(method: string, ...args: unknown[]): void } = server
  const scoped: Pick<Server, 'setRequestHandler'> = {
    setRequestHandler(method: string, ...rest: unknown[]) {
      const handler = rest.pop() as Handler
      forward.setRequestHandler(method, ...rest, async (request: Scoped, ...more: unknown[]) => {
        const uri = request?.params?.uri ?? request?.uri
        if (uri === viewerUri || uri === serversUri || uri === skill.uri) return handler(request, ...more)
        const only = prefixOf(uri)
        const live = await openClients(userId, only ? [only] : undefined)
        for (const [prefix, client] of live.clients) sources.set(prefix, client)
        try {
          const result = await handler(request, ...more)
          if (result?._meta?.errors && Object.keys(live.errors).length) Object.assign(result._meta.errors, live.errors)
          return result
        } finally {
          for (const prefix of live.clients.keys()) sources.delete(prefix)
          await live.close()
        }
      })
    },
  }
  // The viewer also hosts servers' app pages in a nested frame, which inherits the viewer's
  // content security policy, so it allows what those pages declare (_meta.ui.csp) together.
  const viewerEntry = {
    resource: { uri: viewerUri, name: 'Callgeist app viewer', mimeType: viewerMime },
    async read() {
      const pages = connections.flatMap((c) =>
        c.tools.flatMap((t: Tool) => (uiOf(t)?.resourceUri ? [[c.prefix, uiOf(t)!.resourceUri!] as const] : [])),
      )
      const csp: Record<string, Set<string>> = {}
      if (pages.length) {
        const live = await openClients(userId, [...new Set(pages.map(([prefix]) => prefix))])
        try {
          for (const [prefix, uri] of new Map(
            pages.map(([prefix, uri]) => [prefix + '\n' + uri, [prefix, uri]]),
          ).values()) {
            const read = await live.clients
              .get(prefix)
              ?.readResource({ uri })
              .catch(() => undefined)
            for (const content of read?.contents ?? []) {
              const declared = (content._meta?.ui as { csp?: Record<string, string[]> } | undefined)?.csp ?? {}
              for (const [kind, domains] of Object.entries(declared))
                if (Array.isArray(domains))
                  for (const d of domains) if (cspSource.test(String(d))) (csp[kind] ??= new Set()).add(d)
            }
          }
        } finally {
          await live.close()
        }
      }
      return {
        contents: [
          {
            uri: viewerUri,
            mimeType: viewerMime,
            text: await viewer(),
            _meta: {
              ui: { csp: Object.fromEntries(Object.entries(csp).map(([k, v]) => [k, [...v]])), prefersBorder: true },
            },
          },
        ],
      }
    },
  }
  const serversEntry = {
    resource: { uri: serversUri, name: 'Callgeist servers', mimeType: viewerMime },
    // Server icons come from Callgeist itself (/server-icon/<host>), nothing else loads.
    async read() {
      return {
        contents: [
          {
            uri: serversUri,
            mimeType: viewerMime,
            text: await servers(),
            _meta: { ui: { csp: { resourceDomains: [baseURL] }, prefersBorder: true } },
          },
        ],
      }
    },
  }
  registerResources(scoped, sources, () => true, [viewerEntry, serversEntry], { skill, file: skillFile })
  return server
}

// Stateless HTTP handler (2026-07-28, with stateless fallback for 2025-era clients).
export const mcpHandler = createMcpHandler((ctx) => {
  const userId = ctx.authInfo?.extra?.userId
  if (!userId || typeof userId !== 'string') throw Error('Missing user')
  return buildServer(userId, { explorer: ctx.authInfo?.extra?.explorer === true })
})
