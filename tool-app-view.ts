// The tool-app view: shows the MCP App of a connected server inside Claude, ChatGPT and
// other MCP Apps hosts. The AI calls open_tool_app; its result names the server's ui:// page
// (read through Callgeist as callgeist://resources/<prefix>/ui://…). This view loads that page
// into a nested frame and is its host: the page's tool calls and resource reads go back
// through Callgeist (call_tool) with the server's prefix added, links and messages go to the
// real host. The page sees the same protocol as when the AI talks to its server directly.
import { App, type McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { CallToolResult } from '@modelcontextprotocol/client'

// What open_tool_app adds to its result (see mcp.ts).
interface AppInfo {
  tool: string
  prefix: string
  uri: string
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
const unwrap = (prefix: string, uri: string) => uri.replace('callgeist://resources/' + prefix + '/', '')
const wrap = (prefix: string, uri: string) => 'callgeist://resources/' + prefix + '/' + uri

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

async function show(info: AppInfo, result: CallToolResult) {
  const read = await app.readServerResource({ uri: info.uri })
  const page = read.contents[0]
  if (!page || !('text' in page)) throw Error('The app page is empty.')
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
  bridge.onreadresource = async (params) => {
    const got = await app.readServerResource({ uri: wrap(info.prefix, params.uri) })
    return { ...got, contents: got.contents.map((c) => ({ ...c, uri: unwrap(info.prefix, c.uri) })) }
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
  frame.srcdoc = page.text
}

// Bundled as an iife (see bundle() in mcp.ts), so no top-level await.
app.connect().catch((e: unknown) => fail('Could not reach the host: ' + (e instanceof Error ? e.message : String(e))))
