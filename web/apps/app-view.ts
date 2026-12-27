import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import type { CallToolResult, TextContent } from '@modelcontextprotocol/client'
import { hostServerApp, hostContextChanged, textOf, type ServerAppInfo } from './server-app.ts'

// What open_app hands the view: a panel app, or a custom one (html: true).
interface Panel {
  title?: string
  tool: string
  arguments?: Record<string, unknown>
}
interface AppView {
  id: string
  title: string
  panels?: Panel[]
  html?: boolean
}

declare global {
  interface Window {
    callgeist: {
      callTool(name: string, args?: Record<string, unknown>): Promise<CallToolResult>
      json(result: CallToolResult): unknown
    }
  }
}

const app = new App({ name: 'callgeist-viewer', version: '1.0.0' }, {})
const all = document.querySelector<HTMLButtonElement>('header button')!
const section = document.querySelector('section')!

function render(result: CallToolResult) {
  if (result.structuredContent) return JSON.stringify(result.structuredContent, null, 2)
  return result.content
    .map((c) => {
      const block: { type: string; mimeType?: string; uri?: string } = c // not every block has these
      if (c.type !== 'text') return c.type + ' · ' + (block.mimeType ?? block.uri ?? '')
      try {
        return JSON.stringify(JSON.parse(c.text), null, 2)
      } catch {
        return c.text
      }
    })
    .join('\n')
}

// Custom mode: replace the viewer with the app's own HTML. Inline styles and scripts
// run in this sandboxed frame; tool calls go back through Callgeist via call_app_tool.
async function renderCustom(id: string) {
  const loaded = await app.callServerTool({ name: 'get_app_html', arguments: { id } })
  if (loaded.isError) throw Error(render(loaded))
  // get_app_html answers with one text block of JSON
  const { html }: { html: string } = JSON.parse((loaded.content[0] as TextContent).text)
  window.callgeist = {
    async callTool(name: string, args: Record<string, unknown> = {}) {
      const result = await app.callServerTool({ name: 'call_app_tool', arguments: { id, name, arguments: args } })
      if (result.isError) throw Error(render(result))
      return result
    },
    json(result: CallToolResult) {
      if (result.structuredContent) return result.structuredContent
      const text = result.content?.find((c): c is TextContent => c.type === 'text')?.text
      try {
        return JSON.parse(text ?? '')
      } catch {
        return text
      }
    },
  }
  // The viewer allows what every connected server's app declares (_meta.ui.csp). A saved app
  // gets no network of its own on top: it reaches tools only through window.callgeist, so it
  // can't send tool results anywhere. A policy added later only ever narrows the page's policy.
  const lock = document.createElement('meta')
  lock.httpEquiv = 'Content-Security-Policy'
  lock.content = "connect-src 'none'; frame-src 'none'; form-action 'none'"
  document.head.prepend(lock)
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const node of document.head.querySelectorAll('style:not([data-base])')) node.remove()
  for (const node of doc.head.querySelectorAll('style')) document.head.append(node)
  document.body.replaceChildren(...doc.body.childNodes)
  // Parsed scripts are inert; re-create them in order so they run.
  for (const old of [...doc.head.querySelectorAll('script'), ...document.body.querySelectorAll('script')]) {
    const script = document.createElement('script')
    if (old.type) script.type = old.type
    script.textContent = old.textContent
    if (old.isConnected) old.replaceWith(script)
    else document.body.append(script)
  }
}

// A connected server's app (open_app with a name): the viewer becomes that app's host.
let input: Record<string, unknown> = {}
let serverName: string | undefined
app.ontoolinput = ({ arguments: args }) => {
  input = (args?.arguments as Record<string, unknown> | undefined) ?? {}
  serverName = typeof args?.name === 'string' ? args.name : undefined
}
// Hosts like Claude drop the result's _meta; then the viewer asks for the app itself.
async function fetchServerApp(name: string) {
  const got = await app.callServerTool({ name: 'get_server_app', arguments: { name } })
  if (got.isError) throw Error(textOf(got))
  return got.structuredContent as unknown as ServerAppInfo
}
async function showServerApp(info: ServerAppInfo | string, result: CallToolResult) {
  try {
    document.body.classList.add('server-app')
    if (typeof info === 'string') info = await fetchServerApp(info)
    await hostServerApp(app, info, result, input, document.body)
  } catch (e) {
    document.body.classList.remove('server-app')
    document.body.replaceChildren()
    const failed = document.createElement('p')
    failed.className = 'failed'
    failed.textContent = 'Could not open the app: ' + (e instanceof Error ? e.message : String(e))
    document.body.append(failed)
  }
}

let rendered: string | undefined
app.ontoolresult = async (initial) => {
  const structured = initial.structuredContent as Record<string, unknown> | undefined
  const server = (initial._meta?.['callgeist.com/app'] ?? structured?.['callgeist.com/app']) as
    ServerAppInfo | undefined
  if (server) return showServerApp(server, initial)
  if (serverName && !initial.isError) return showServerApp(serverName, initial)
  if (initial.isError) {
    section.textContent = textOf(initial)
    section.className = 'failed'
    return
  }
  // open_app answers with one text block of JSON
  const { id, title, panels = [], html }: AppView = JSON.parse((initial.content[0] as TextContent).text)
  if (html) {
    // A custom app may run its own MCP Apps handshake, which makes the host resend
    // the tool result. Render once so the app isn't replaced in a loop.
    if (rendered === id) return
    rendered = id
    try {
      await renderCustom(id)
    } catch (e) {
      document.querySelector('h1')!.textContent = title
      section.textContent = e instanceof Error ? e.message : String(e)
      section.className = 'failed'
    }
    return
  }
  document.querySelector('h1')!.textContent = title
  section.replaceChildren()
  let running = 0
  const actions = panels.map((panel, index) => {
    const card = document.createElement('article')
    card.innerHTML = '<h2></h2><code></code><footer><small>Ready</small><button>Run</button></footer><pre hidden></pre>'
    card.querySelector('h2')!.textContent = panel.title || panel.tool
    card.querySelector('code')!.textContent = panel.tool + ' ' + JSON.stringify(panel.arguments ?? {})
    const status = card.querySelector('small')!
    const button = card.querySelector('button')!
    const output = card.querySelector('pre')!
    section.append(card)
    async function run() {
      if (button.disabled) return
      running++
      all.disabled = button.disabled = true
      status.textContent = 'Running…'
      output.hidden = true
      card.classList.remove('failed')
      try {
        const response = await app.callServerTool({ name: 'run_app_panel', arguments: { id, index } })
        if (response.isError) throw Error(render(response))
        output.textContent = render(response)
        status.textContent = 'Updated ' + new Date().toLocaleTimeString()
      } catch (e) {
        card.classList.add('failed')
        status.textContent = 'Error'
        output.textContent = e instanceof Error ? e.message : String(e)
      } finally {
        output.hidden = button.disabled = false
        button.textContent = 'Run again'
        running--
        all.disabled = running > 0
      }
    }
    button.onclick = run
    return run
  })
  all.disabled = false
  all.onclick = () => Promise.all(actions.map((run) => run()))
}
// Take on the host's theme and style variables (MCP Apps hostContext).
function useHostStyle(context: McpUiHostContext | undefined) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}
app.onhostcontextchanged = (context) => {
  useHostStyle(context)
  hostContextChanged(context)
}
app.connect().then(() => useHostStyle(app.getHostContext()))
