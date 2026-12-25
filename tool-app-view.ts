// The tool-app view: shows the MCP App of a connected server inside Claude, ChatGPT and
// other MCP Apps hosts. The AI calls open_tool_app; its result names the server's ui:// page
// (read through Callgeist as callgeist://resources/<prefix>/ui://…). This view loads that page
// into a nested frame and is its host: the page's tool calls and resource reads go back
// through Callgeist (call_tool) with the server's prefix added, links and messages go to the
// real host. The page sees the same protocol as when the AI talks to its server directly.
import { App, type McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { CallToolResult, ReadResourceResult } from '@modelcontextprotocol/client'

// What open_tool_app adds to its result (see mcp.ts).
interface AppInfo {
  tool: string
  prefix: string
  uri: string
  html?: string // the page itself: ChatGPT lets this view read only its own resource
}

const app = new App({ name: 'callgeist-tool-app', version: '1.0.0' }, {}, { autoResize: true })
const status = document.getElementById('status')!
let input: Record<string, unknown> = {}
let bridge: AppBridge | undefined

const fail = (message: string) => {
  status.hidden = false
  status.textContent = message
  status.className = 'failed'
}

app.ontoolinput = ({ arguments: args }) => {
  // open_tool_app's own arguments: { name, arguments }; the page gets the inner arguments.
  input = (args?.arguments as Record<string, unknown> | undefined) ?? {}
}

app.ontoolresult = async (result) => {
  const info = result._meta?.['callgeist.com/app'] as AppInfo | undefined
  if (!info) return fail(result.isError ? textOf(result) : 'This tool has no app.')
  try {
    await show(info, result)
  } catch (e) {
    fail('Could not open the app: ' + (e instanceof Error ? e.message : String(e)))
  }
}

const textOf = (result: CallToolResult) =>
  result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n') || 'The tool failed.'

// The page, when it didn't come with open_tool_app's result: first through the app-only
// read_tool_resource tool (works where hosts limit resource reads), then a plain read.
async function readPage(info: AppInfo) {
  const uri = info.uri.replace('callgeist://resources/' + info.prefix + '/', '')
  const got = await app
    .callServerTool({ name: 'read_tool_resource', arguments: { prefix: info.prefix, uri } })
    .catch(() => undefined)
  const viaTool = got && !got.isError && (got.structuredContent as ReadResourceResult | undefined)?.contents[0]
  if (viaTool && 'text' in viaTool) return viaTool.text
  const page = (await app.readServerResource({ uri: info.uri })).contents[0]
  return page && 'text' in page ? page.text : undefined
}

async function show(info: AppInfo, result: CallToolResult) {
  const html = info.html ?? (await readPage(info))
  if (!html) throw Error('The app page is empty.')
  await bridge?.close()
  const frame = document.createElement('iframe')
  // No same-origin: the page can't reach this view, only talk to it by messages.
  frame.sandbox = 'allow-scripts allow-forms'
  frame.title = info.tool
  status.hidden = true
  document.body.append(frame)

  const context: McpUiHostContext = app.getHostContext() ?? {}
  bridge = new AppBridge(
    null,
    { name: 'callgeist', version: '1.0.0' },
    { serverTools: {}, serverResources: {}, openLinks: {}, logging: {} },
    { hostContext: context },
  )
  // The page names its server's tools without the prefix; Callgeist needs prefix__name.
  bridge.oncalltool = (params) =>
    app.callServerTool({
      name: 'call_tool',
      arguments: { name: info.prefix + '__' + params.name, arguments: params.arguments ?? {} },
    })
  // Through the app-only read_tool_resource tool: works in hosts that limit resource reads.
  bridge.onreadresource = async (params) => {
    const got = await app.callServerTool({
      name: 'read_tool_resource',
      arguments: { prefix: info.prefix, uri: params.uri },
    })
    if (got.isError) throw Error(textOf(got))
    return got.structuredContent as ReadResourceResult
  }
  bridge.onopenlink = (params) => app.openLink(params)
  bridge.onmessage = (params) => app.sendMessage(params)
  bridge.onsizechange = ({ height }) => {
    if (height) frame.style.height = height + 'px'
  }
  bridge.oninitialized = async () => {
    await bridge!.sendToolInput({ arguments: input })
    // The page gets its server's own result, without Callgeist's note.
    const { 'callgeist.com/app': _, ...meta } = result._meta ?? {}
    await bridge!.sendToolResult({ ...result, _meta: meta })
  }
  app.onhostcontextchanged = (params) => bridge?.sendHostContextChange(params)
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!))
  frame.srcdoc = html
}

// Bundled as an iife (see bundle() in mcp.ts), so no top-level await.
app.connect().catch((e: unknown) => fail('Could not reach the host: ' + (e instanceof Error ? e.message : String(e))))
