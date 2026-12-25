// The Servers app: shown inside Claude, ChatGPT and other MCP Apps hosts when the AI
// lists or adds servers. People see their servers, add one by link, sign in with a
// button and remove servers, without leaving the chat.
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'callgeist-servers', version: '1.0.0' }, {})
const $ = id => document.getElementById(id)
let base = '' // Callgeist's address, for server icons

function el(parent, tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  parent?.append(node)
  return node
}
const data = result => {
  if (result.structuredContent) return result.structuredContent
  const text = result.content?.find(c => c.type === 'text')?.text
  try { return JSON.parse(text) } catch { return text }
}
const pretty = name => name.charAt(0).toUpperCase() + name.slice(1)

function icon(parent, server) {
  const box = el(parent, 'span', pretty(server.name).charAt(0), 'ico')
  if (!base) return
  const img = new Image()
  img.alt = ''
  img.onload = () => { if (img.naturalWidth > 1) box.replaceChildren(img) }
  img.src = base + '/server-icon/' + encodeURIComponent(new URL(server.url).hostname)
}

// A sign-in that add_server started: a button that opens it in the browser.
const pending = new Map()

function render(servers) {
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
      if (remove.textContent !== 'Confirm') { remove.textContent = 'Confirm'; return }
      remove.disabled = true
      await call('remove_server', { name: server.name })
      refresh()
    }
  }
  for (const [name, item] of pending) {
    if (servers.some(s => s.name === name)) { pending.delete(name); continue }
    const row = el(list, 'li', '', 'pending')
    icon(row, item)
    const main = el(row, 'div', '', 'main')
    el(main, 'b', pretty(name))
    el(main, 'span', 'Sign in to finish connecting')
    el(row, 'button', 'Sign in').onclick = () => app.openLink({ url: item.signInUrl })
  }
  if (!list.children.length) el(list, 'li', 'No servers yet. Paste a server link below, or ask your AI to move the servers you already use.', 'empty')
}

async function call(name, args = {}) {
  const result = await app.callServerTool({ name, arguments: args })
  if (result.isError) throw Error(result.content?.[0]?.text ?? 'Failed')
  return data(result)
}
async function refresh() {
  try { render((await call('list_servers')).servers) }
  catch (e) { $('note').textContent = e.message; $('note').className = 'error' }
}

$('add').onsubmit = async event => {
  event.preventDefault()
  const button = $('add').querySelector('button')
  button.disabled = true
  $('note').className = ''
  try {
    const result = await call('add_server', { url: $('url').value.trim() })
    if (result.signInUrl) {
      pending.set(result.name, { name: result.name, url: $('url').value.trim(), signInUrl: result.signInUrl })
      $('note').textContent = 'Click Sign in. Come back here when you are done; the list updates by itself.'
    } else $('note').textContent = pretty(result.name) + (result.status === 'connected' ? ' is connected.' : ' was already connected.')
    $('url').value = ''
    await refresh()
  } catch (e) { $('note').textContent = e.message; $('note').className = 'error' }
  button.disabled = false
}

// After a sign-in in another tab, people come back here: refresh then.
addEventListener('focus', () => { if (pending.size) refresh() })
document.addEventListener('visibilitychange', () => { if (!document.hidden && pending.size) refresh() })

function useHostStyle(context) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}
app.onhostcontextchanged = useHostStyle
app.ontoolresult = result => {
  const value = data(result)
  if (value?.base) base = value.base
  if (value?.signInUrl) pending.set(value.name, { name: value.name, url: value.url, signInUrl: value.signInUrl })
  if (Array.isArray(value?.servers)) render(value.servers)
  else refresh()
}
app.connect().then(() => useHostStyle(app.getHostContext()))
