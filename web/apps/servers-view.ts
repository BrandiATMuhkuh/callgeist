// The Servers app: shown inside Claude, ChatGPT and other MCP Apps hosts when the AI
// lists or adds servers. People see their servers, add one by link, sign in with a
// button and remove servers, without leaving the chat.
import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import type { CallToolResult, TextContent } from '@modelcontextprotocol/client'

// The JSON the server tools answer with (list_servers, add_server, manage_servers).
interface Server {
  name: string
  url: string
  icon?: string
  status: string
  tools: number
}
interface Reply {
  servers?: Server[]
  base?: string
  name: string
  url?: string
  status?: string
  signInUrl?: string
}
interface Pending {
  name: string
  url?: string
  signInUrl: string
}

const app = new App({ name: 'callgeist-servers', version: '1.0.0' }, {})
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
let base = '' // Callgeist's address, for server icons

function el<K extends keyof HTMLElementTagNameMap>(
  parent: Element | null | undefined,
  tag: K,
  text?: string,
  className?: string,
) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  parent?.append(node)
  return node
}
const data = (result: CallToolResult): unknown => {
  if (result.structuredContent) return result.structuredContent
  const text = result.content?.find((c): c is TextContent => c.type === 'text')?.text
  try {
    return JSON.parse(text ?? '')
  } catch {
    return text
  }
}
const pretty = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

function icon(parent: Element, server: { name: string; url?: string; icon?: string }) {
  const box = el(parent, 'span', pretty(server.name).charAt(0), 'ico')
  if (!base) return
  const img = new Image()
  img.alt = ''
  img.onload = () => {
    if (img.naturalWidth > 1) box.replaceChildren(img)
  }
  img.src = server.icon ?? base + '/server-icon/' + encodeURIComponent(new URL(server.url!).hostname)
}

// A sign-in that add_server started: a button that opens it in the browser.
const pending = new Map<string, Pending>()

function render(servers: Server[]) {
  const list = $('list')
  list.replaceChildren()
  $('count').textContent = servers.length + (servers.length === 1 ? ' server' : ' servers')
  for (const server of servers) {
    const row = el(list, 'li', '', server.status === 'connected' ? '' : 'bad')
    icon(row, server)
    const main = el(row, 'div', '', 'main')
    el(main, 'b', pretty(server.name))
    el(main, 'span', new URL(server.url).host)
    el(row, 'span', server.status === 'connected' ? server.tools + ' tools' : 'not working', 'n')
    const remove = el(row, 'button', 'Remove', 'ghost')
    remove.onclick = async () => {
      if (remove.textContent !== 'Confirm') {
        remove.textContent = 'Confirm'
        return
      }
      remove.disabled = true
      await call('remove_server', { name: server.name })
      refresh()
    }
  }
  for (const [name, item] of pending) {
    if (servers.some((s) => s.name === name)) {
      pending.delete(name)
      continue
    }
    const row = el(list, 'li', '', 'pending')
    icon(row, item)
    const main = el(row, 'div', '', 'main')
    el(main, 'b', pretty(name))
    el(main, 'span', 'Sign in to finish connecting')
    el(row, 'button', 'Sign in').onclick = () => app.openLink({ url: item.signInUrl })
  }
  if (!list.children.length)
    el(
      list,
      'li',
      'No servers yet. Paste a server link below, or ask your AI to move the servers you already use.',
      'empty',
    )
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await app.callServerTool({ name, arguments: args })
  const first = result.content?.[0]
  if (result.isError) throw Error((first?.type === 'text' ? first.text : undefined) ?? 'Failed')
  return data(result) as Reply // these tools answer with a JSON object
}
async function refresh() {
  try {
    render((await call('list_servers')).servers!)
  } catch (e) {
    $('note').textContent = e instanceof Error ? e.message : String(e)
    $('note').className = 'error'
  }
}

$<HTMLFormElement>('add').onsubmit = async (event) => {
  event.preventDefault()
  const button = $('add').querySelector('button')!
  button.disabled = true
  $('note').className = ''
  try {
    const result = await call('add_server', { url: $<HTMLInputElement>('url').value.trim() })
    if (result.signInUrl) {
      pending.set(result.name, {
        name: result.name,
        url: $<HTMLInputElement>('url').value.trim(),
        signInUrl: result.signInUrl,
      })
      $('note').textContent = 'Click Sign in. Come back here when you are done; the list updates by itself.'
    } else
      $('note').textContent =
        pretty(result.name) + (result.status === 'connected' ? ' is connected.' : ' was already connected.')
    $<HTMLInputElement>('url').value = ''
    await refresh()
  } catch (e) {
    $('note').textContent = e instanceof Error ? e.message : String(e)
    $('note').className = 'error'
  }
  button.disabled = false
}

// After a sign-in in another tab, people come back here: refresh then.
addEventListener('focus', () => {
  if (pending.size) refresh()
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && pending.size) refresh()
})

function useHostStyle(context: McpUiHostContext | undefined) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}
app.onhostcontextchanged = useHostStyle
app.ontoolresult = (result) => {
  const value = data(result) as Reply | undefined // a JSON object, or the text when it isn't one
  if (value?.base) base = value.base
  if (value?.signInUrl) pending.set(value.name, { name: value.name, url: value.url, signInUrl: value.signInUrl })
  if (Array.isArray(value?.servers)) render(value.servers)
  else refresh()
}
app.connect().then(() => useHostStyle(app.getHostContext()))
