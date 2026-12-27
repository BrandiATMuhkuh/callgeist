// Hosting a connected server's MCP App inside Callgeist's app viewer (open_app with a
// server app's name). The viewer loads the server's ui:// page into a nested frame and is its
// host: the page's tool calls and resource reads go back through Callgeist (call_tool,
// read_tool_resource) with the server's prefix added; links and messages go to the real host.
// The page sees the same protocol as when the AI talks to its server directly.
import type { App, McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { CallToolResult, ReadResourceResult } from '@modelcontextprotocol/client'

// What open_app adds to a server app's result (see mcp.ts).
export interface ServerAppInfo {
  tool: string
  title?: string
  prefix: string
  uri: string
  html?: string // the page itself: ChatGPT lets a view read only its own resource
}

let bridge: AppBridge | undefined
// Pass host theme changes on to the hosted page.
export const hostContextChanged = (params: McpUiHostContext) => bridge?.sendHostContextChange(params)

export const textOf = (result: CallToolResult) =>
  result.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n') || 'The tool failed.'

// The page, when it didn't come with open_app's result: first through the app-only
// read_tool_resource tool (works where hosts limit resource reads), then a plain read.
async function readPage(app: App, info: ServerAppInfo) {
  const uri = info.uri.replace('callgeist://resources/' + info.prefix + '/', '')
  const got = await app
    .callServerTool({ name: 'read_tool_resource', arguments: { prefix: info.prefix, uri } })
    .catch(() => undefined)
  const viaTool = got && !got.isError && (got.structuredContent as ReadResourceResult | undefined)?.contents[0]
  if (viaTool && 'text' in viaTool) return viaTool.text
  const page = (await app.readServerResource({ uri: info.uri })).contents[0]
  return page && 'text' in page ? page.text : undefined
}

export async function hostServerApp(
  app: App,
  info: ServerAppInfo,
  result: CallToolResult,
  input: Record<string, unknown>,
  mount: HTMLElement,
) {
  const html = info.html ?? (await readPage(app, info))
  if (!html) throw Error('The app page is empty.')
  await bridge?.close()
  mount.replaceChildren()
  const frame = document.createElement('iframe')
  // No same-origin: the page can't reach this view, only talk to it by messages.
  frame.sandbox = 'allow-scripts allow-forms'
  frame.title = info.tool
  mount.append(frame)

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
  const current = bridge
  bridge.oninitialized = async () => {
    await current.sendToolInput({ arguments: input })
    // The page gets its server's own result, without Callgeist's note.
    const { 'callgeist.com/app': _, ...meta } = result._meta ?? {}
    const { 'callgeist.com/app': __, ...structured } = (result.structuredContent ?? {}) as Record<string, unknown>
    await current.sendToolResult({
      ...result,
      _meta: meta,
      structuredContent: Object.keys(structured).length ? structured : undefined,
    })
  }
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!))
  frame.srcdoc = html
}
