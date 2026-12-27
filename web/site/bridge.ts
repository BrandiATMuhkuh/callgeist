// The signed-in app (Apps, Tools, Settings) and the landing page for visitors.
// One HTML page; the path picks what is shown.
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { McpUiHostStyles } from '@modelcontextprotocol/ext-apps'
import type { CallToolRequestParams, CallToolResult, TextContent } from '@modelcontextprotocol/client'
import { hostTheme, hostStyles } from '../shared/host-style.ts'
import { wire } from './landing.ts'
import { passkeysWork, addPasskey, deletePasskey } from '../shared/passkeys.ts'
import { publicServers } from '../../shared/public-servers.ts'
import { phoneMenu } from '../shared/menu.ts'

phoneMenu()

// What /account/info, /app and list_apps answer.
type Time = string | number
interface Client {
  id: string
  name: string
  allowedAt: Time
  lastUsed: Time | null
}
interface Passkey {
  id: string
  name: string | null
  deviceType: string
  backedUp: boolean | number
  createdAt: Time
}
interface Account {
  account: string
  createdAt: Time
  mcpUrl: string
  clients: Client[]
  installLinks: Record<string, string>
  passkeys?: Passkey[]
  keys?: AccountKey[]
  providers?: { google?: boolean }
  linked?: { provider: string; createdAt: Time }[]
}
interface AccountKey {
  id: string
  label: string
  createdAt: Time
  lastUsed: Time | null
}
interface Provider {
  url: string
  version?: string
}
interface DiscoveredTool {
  name: string
  _meta?: { ui?: { resourceUri?: string } }
}
interface Discovery {
  providers: Record<string, Provider>
  failures: Record<string, string>
  tools: DiscoveredTool[]
  mcpUrl: string
  version?: string
}
interface AppSummary {
  id: string
  title: string
  tools: string[]
}
type PublicServer = (typeof publicServers)[number]

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T
const pretty = (name: string) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : '')
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

function el<K extends keyof HTMLElementTagNameMap>(parent: Element | null, tag: K, text?: string, className?: string) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  parent?.append(node)
  return node
}

function toast(text: string, bad = false) {
  document.querySelector('.toast')?.remove()
  const node = el(document.body, 'div', text, 'toast' + (bad ? ' bad' : ''))
  setTimeout(() => node.remove(), 3200)
}

// "today, 13:13" · "yesterday, 09:02" · "3 Dec" · "3 Dec 2025"
function when(value: Time) {
  const date = new Date(value)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (days === 0) return 'today, ' + time
  if (days === 1) return 'yesterday, ' + time
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(!sameYear && { year: 'numeric' }) })
}

async function copy(button: HTMLElement, text: string) {
  await navigator.clipboard.writeText(text)
  const label = button.textContent
  button.textContent = 'Copied'
  setTimeout(() => {
    button.textContent = label
  }, 1500)
}

async function post<T = unknown>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error ?? data.message ?? response.statusText)
  return data
}

async function call(params: CallToolRequestParams): Promise<CallToolResult> {
  const response = await fetch('/call', { method: 'POST', body: JSON.stringify(params) })
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
// Callgeist's own tools answer with one text block (JSON, or the error message).
async function tool(name: string, args: Record<string, unknown> = {}) {
  const result = await call({ name, arguments: args })
  if (result.isError) throw Error((result.content?.[0] as TextContent | undefined)?.text ?? 'Failed')
  return result
}

for (const close of document.querySelectorAll<HTMLElement>('[data-close]'))
  close.onclick = () => close.closest('dialog')!.close()

// ---------- Start: who is this, which page ----------

let discovery: Discovery | undefined // { providers, failures, tools, mcpUrl }
let account: Account // { account, createdAt, mcpUrl, clients }

async function start() {
  const response = await fetch('/account/info')
  if (response.status === 401) {
    if (location.pathname !== '/')
      return location.replace('/login?' + new URLSearchParams({ login: '', next: location.pathname + location.search }))
    $('#guestNav').hidden = false
    $('#landing').hidden = false
    if (new URLSearchParams(location.search).has('from')) {
      $('#fromMcp').hidden = false
      $('#fromMcp code').textContent = location.origin + '/mcp'
      history.replaceState(null, '', '/')
    }
    document.body.classList.remove('loading')
    return
  }
  account = await response.json()
  try {
    localStorage.setItem('callgeist-has-account', '1')
  } catch {
    /* storage blocked (private mode): only a hint */
  }
  $('#appNav').hidden = false
  $('#userNav').hidden = false
  document.body.classList.add('signed-in')
  document.body.classList.remove('loading')
  // The landing page stays at / for everyone; the dashboard is at /connections.
  if (location.pathname === '/') {
    for (const main of document.querySelectorAll('main')) main.hidden = true
    $('#landing').hidden = false
    return
  }
  await show()
}

async function show() {
  const path = location.pathname
  const app = /^\/apps\/([^/]+)$/.exec(path)
  const page = app ? 'app' : path === '/apps' ? 'apps' : path === '/settings' ? 'settings' : 'connections'
  for (const main of document.querySelectorAll('main')) main.hidden = main.id !== 'page-' + page
  for (const link of document.querySelectorAll<HTMLElement>('#appNav a')) {
    if (link.dataset.page === (page === 'app' ? 'apps' : page)) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  if (page === 'apps') await showApps()
  if (page === 'app') await showApp(decodeURIComponent(app![1]))
  if (page === 'connections') await showConnections()
  if (page === 'settings') showSettings()
}

start().catch((e) => {
  document.body.classList.remove('loading')
  toast(errorText(e), true)
})

// The tool list comes from the user's own MCP connection (it reaches every connected service).
async function loadDiscovery(fresh = false) {
  if (discovery && !fresh) return discovery
  const response = await fetch('/app')
  if (!response.ok) throw Error(await response.text())
  const data: Discovery = await response.json()
  discovery = { ...data, providers: data.providers ?? {}, failures: data.failures ?? {} }
  return discovery
}
const connected = (d: Pick<Discovery, 'providers'>) => Object.entries(d.providers).filter(([, p]) => p.url)

// ---------- Apps ----------

const titleOf = (prefix: string) => publicServers.find((p) => p.prefix === prefix)?.name ?? pretty(prefix)

async function showApps() {
  const grid = $('#appGrid')
  $('#appsError').textContent = ''
  try {
    const apps: AppSummary[] = JSON.parse(((await tool('list_apps')).content[0] as TextContent).text)
    await loadDiscovery().catch(() => undefined) // for server apps' logos
    grid.replaceChildren()
    $('#noApps').hidden = apps.length > 0
    for (const app of apps) {
      const card = el(grid, 'a', '', 'card app-card')
      card.href = '/apps/' + encodeURIComponent(app.id)
      appIcon(card, app, 'icon')
      el(card, 'h3', app.title)
      sourcesLine(el(card, 'p', '', 'uses app-sources'), app)
    }
  } catch (e) {
    $('#appsError').textContent = errorText(e)
  }
}

let activeBridge: AppBridge | undefined
// The viewer's content security policy, as MCP Apps hosts apply it: from the resource's
// _meta.ui.csp (the domains connected servers' app pages declare), nothing else.
interface AppCsp {
  connectDomains?: string[]
  resourceDomains?: string[]
  frameDomains?: string[]
}
function withCsp(html: string, csp: AppCsp = {}) {
  // Only https://host[:port] sources, so a server can't widen the policy or add directives.
  const safe = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i
  const list = (domains?: string[]) =>
    (domains ?? [])
      .filter((d) => safe.test(d))
      .map((d) => ' ' + d)
      .join('')
  const res = list(csp.resourceDomains)
  const policy =
    `default-src 'none'; script-src 'unsafe-inline'${res}; style-src 'unsafe-inline'${res}; ` +
    `img-src data: blob:${res}; font-src data:${res}; media-src data: blob:${res}; ` +
    `connect-src${list(csp.connectDomains) || " 'none'"}; frame-src${list(csp.frameDomains) || " 'none'"}`
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy.replaceAll('"', '&quot;')}">`
  const charset = /<meta charset="?utf-8"?\s*\/?>/i
  return charset.test(html) ? html.replace(charset, (m) => m + meta) : meta + html
}

async function showApp(id: string) {
  const view = $('#appView')
  $('#appError').textContent = ''
  $('#appTitle').textContent = ''
  view.replaceChildren()
  // A connected server's app is named prefix__tool; a saved app has a UUID.
  const server = id.includes('__') ? id.slice(0, id.indexOf('__')) : undefined
  try {
    const d = await loadDiscovery()
    const initial = await tool('open_app', server ? { name: id } : { id })
    if (initial.isError) throw Error((initial.content[0] as TextContent | undefined)?.text ?? 'The app failed.')
    const info = initial._meta?.['callgeist.com/app'] as { title?: string } | undefined
    const definition: { id: string; title: string } = server
      ? { id, title: info?.title ?? id }
      : JSON.parse((initial.content[0] as TextContent).text)
    $('#appTitle').textContent = definition.title
    document.title = definition.title + ' · Callgeist'
    // open_app always names its UI resource; a missing one throws here as before.
    const uri = (d.tools.find((t) => t.name === 'open_app') as { _meta: { ui: { resourceUri: string } } })._meta.ui
      .resourceUri
    const response = await fetch('/read', { method: 'POST', body: JSON.stringify({ uri }) })
    if (!response.ok) throw Error(await response.text())
    const [resource]: { text: string; _meta?: { ui?: { csp?: AppCsp } } }[] = await response.json()
    await activeBridge?.close()
    const frame = document.createElement('iframe')
    frame.sandbox = 'allow-scripts'
    frame.title = definition.title
    view.replaceChildren(frame)
    const bridge = new AppBridge(
      null,
      { name: 'callgeist', version: '1' },
      { serverTools: {} },
      { hostContext: { theme: hostTheme, styles: hostStyles as McpUiHostStyles } },
    )
    activeBridge = bridge
    bridge.oncalltool = (params) => {
      // A server app calls its own server's tools and resources, nothing else.
      if (server) {
        const target = String(params.arguments?.name ?? '')
        if (params.name === 'call_tool' && target.startsWith(server + '__')) return call(params)
        if (params.name === 'read_tool_resource' && params.arguments?.prefix === server) return call(params)
        throw Error('Invalid app call: ' + params.name)
      }
      // Apps may call any proxied tool, through standard MCP Apps tools/call.
      if (params.name.includes('__') || params.name === 'search_tools') {
        return call({
          name: 'call_app_tool',
          arguments: { id: definition.id, name: params.name, arguments: params.arguments ?? {} },
        })
      }
      if (
        !['run_app_panel', 'get_app_html', 'call_app_tool'].includes(params.name) ||
        params.arguments?.id !== definition.id
      )
        throw Error('Invalid app call: ' + params.name)
      return call(params)
    }
    bridge.onsizechange = ({ height }) => {
      if (height) frame.style.height = height + 12 + 'px'
    }
    bridge.oninitialized = async () => {
      await bridge.sendToolInput({ arguments: server ? { name: id, arguments: {} } : { id: definition.id } })
      await bridge.sendToolResult(initial)
    }
    await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!))
    frame.srcdoc = withCsp(resource.text, resource._meta?.ui?.csp)
  } catch (e) {
    $('#appError').textContent = errorText(e)
  }
}

// ---------- Connections ----------

// The logo of a well-known AI client (Claude, ChatGPT, Codex…); a letter for others.
const aiBrands: [RegExp, string][] = [
  [/claude code/i, 'claude-code'],
  [/claude/i, 'claude'],
  [/codex/i, 'codex'],
  [/chatgpt|openai/i, 'chatgpt'],
  [/cursor/i, 'cursor'],
  [/visual studio code|vs ?code/i, 'vscode'],
  [/gemini/i, 'gemini'],
  [/copilot/i, 'copilot'],
]
function aiIcon(parent: Element, name: string, className = 'ico') {
  const brand = aiBrands.find(([pattern]) => pattern.test(name))?.[1]
  const box = el(
    parent,
    'span',
    brand ? '' : name.trim().charAt(0).toUpperCase(),
    className + (brand ? ' brand-ico' : ''),
  )
  if (brand) {
    const img = new Image()
    img.alt = ''
    img.src = '/brand/' + brand + '.svg'
    box.append(img)
  }
  return box
}

// A server's icon, fetched by Callgeist (/server-icon/<host>); a letter until it loads.
function serverIcon(parent: Element, prefix: string, url: string) {
  const box = el(parent, 'span', titleOf(prefix).charAt(0), 'ico')
  const img = new Image()
  img.alt = ''
  img.onload = () => {
    if (img.naturalWidth > 1) box.replaceChildren(img)
  }
  img.src = '/server-icon/' + encodeURIComponent(new URL(url).hostname)
  return box
}

async function showConnections() {
  const list = $('#toolList')
  $('#homeUrl').textContent = account.mcpUrl
  $('#copyHomeUrl').onclick = () => copy($('#copyHomeUrl'), account.mcpUrl)
  const hour = new Date().getHours()
  $('#hello').textContent = (hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening') + ' · your hub'
  showRecentApps()
  try {
    const d = await loadDiscovery()
    $('#toolsLoading').hidden = true
    list.replaceChildren()
    const mine = connected(d)
    const toolCount = (prefix: string) => (d.tools ?? []).filter((t) => t.name.startsWith(prefix + '__')).length
    const failures = Object.keys(d.failures)

    // The picture: AIs with access -> Callgeist -> servers.
    const ai = $('#flowAi'),
      servers = $('#flowServers')
    ai.replaceChildren(ai.firstElementChild!)
    servers.replaceChildren(servers.firstElementChild!)
    for (const client of account.clients.slice(0, 5)) {
      const chip = el(ai, 'div', '', 'chip')
      aiIcon(chip, client.name)
      chip.title = client.name
      el(chip, 'span', client.name.replace(/\s*\(.*\)$/, ''))
    }
    if (!account.clients.length) {
      const add = el(ai, 'a', '+ Add your AI', 'chip ghost')
      add.href = '/settings'
    }
    for (const [prefix, provider] of mine.slice(0, 6)) {
      const chip = el(servers, 'div', '', 'chip' + (d.failures[prefix] ? ' bad' : ''))
      serverIcon(chip, prefix, provider.url)
      chip.title = titleOf(prefix)
      el(chip, 'span', titleOf(prefix))
      el(chip, 'span', d.failures[prefix] ? 'error' : String(toolCount(prefix)), 'n')
    }
    el(servers, 'button', '+ Add server', 'chip ghost').onclick = () => openAdd()
    wire($('#myFlow'))

    $('#statServers').textContent = String(mine.length)
    $('#statTools').textContent = String((d.tools ?? []).filter((t) => t.name.includes('__')).length)
    $('#statAi').textContent = String(account.clients.length)

    for (const [prefix, provider] of mine) {
      const row = el(list, 'div', '', 'row')
      serverIcon(row, prefix, provider.url)
      const main = el(row, 'div', '', 'main')
      el(main, 'b', titleOf(prefix))
      el(main, 'span', new URL(provider.url).host)
      if (d.failures[prefix]) el(row, 'span', 'Error', 'badge bad')
      else el(row, 'span', toolCount(prefix) + ' tools', 'meta')
      el(row, 'button', 'Edit', 'btn sm ghost').onclick = () => openEdit(prefix)
      el(row, 'button', 'Disconnect', 'btn sm ghost').onclick = () => disconnect(prefix)
    }
    for (const prefix of failures.filter((p) => !mine.some(([m]) => m === p))) {
      const row = el(list, 'div', '', 'row')
      el(row, 'span', titleOf(prefix).charAt(0), 'ico')
      const main = el(row, 'div', '', 'main')
      el(main, 'b', titleOf(prefix))
      el(main, 'span', 'Not working right now. Disconnect it and add it again.')
      el(row, 'span', 'Error', 'badge bad')
      el(row, 'button', 'Disconnect', 'btn sm ghost').onclick = () => disconnect(prefix)
    }
    showPublicServers(mine)
    const count = list.children.length
    list.hidden = count === 0
    $('#noServers').hidden = count > 0
    // Setup shows until both steps are done; after that the page is just the overview.
    const done = Number(account.clients.length > 0) + Number(mine.length > 0)
    $('#stepAi').classList.toggle('done', account.clients.length > 0)
    $('#stepTools').classList.toggle('done', mine.length > 0)
    $('#start').hidden = done === 2
    requestAnimationFrame(() => {
      $('#progressBar').style.width = (done / 2) * 100 + '%'
    })
  } catch (e) {
    $('#toolsLoading').textContent = errorText(e)
  }

  const query = new URLSearchParams(location.search)
  const name = titleOf(query.get('prefix') ?? '')
  const status = query.get('status')
  if (status === 'connected') toast(name + ' is connected. You can go back to your AI.')
  if (status === 'disconnected') toast(name + ' is disconnected')
  if (status === 'saved') toast(name + ' is saved')
  if (status === 'cancelled') toast('Sign-in was cancelled', true)
  if (status === 'failed') toast('Sign-in failed. Please try again.', true)
  if (status === 'expired') toast('That sign-in link expired. Ask your AI to add the server again.', true)
  if (query.has('add')) openAdd() // the docs page's Add server button
  if (query.size) history.replaceState(null, '', '/connections')
}

// "Uses" line of an app: each server it calls, with that server's logo.
// A saved app's first letter; a connected server's app shows that server's logo.
function appIcon(parent: HTMLElement, app: AppSummary, className: string) {
  const prefix = app.id.includes('__') ? app.id.slice(0, app.id.indexOf('__')) : ''
  const url = prefix && discovery?.providers[prefix]?.url
  if (url) serverIcon(parent, prefix, url).className = className + ' server-app-ico'
  else el(parent, 'div', app.title.trim().charAt(0).toUpperCase(), className)
}

async function sourcesLine(line: HTMLElement, app: AppSummary) {
  const prefixes = [...new Set(app.tools.filter((t) => t.includes('__')).map((t) => t.split('__')[0]))]
  if (!prefixes.length) {
    line.textContent = 'Callgeist'
    return
  }
  const urls = Object.fromEntries(
    connected(await loadDiscovery().catch(() => ({ providers: {} }))).map(([prefix, p]) => [prefix, p.url]),
  )
  for (const prefix of prefixes) {
    const item = el(line, 'span', '', 'source')
    if (urls[prefix]) serverIcon(item, prefix, urls[prefix])
    el(item, 'span', titleOf(prefix))
  }
}

async function showRecentApps() {
  const box = $('#recentApps')
  try {
    const apps: AppSummary[] = JSON.parse(((await tool('list_apps')).content[0] as TextContent).text)
    await loadDiscovery().catch(() => undefined) // for server apps' logos
    $('#statApps').textContent = String(apps.length)
    box.replaceChildren()
    for (const app of apps.slice(0, 4)) {
      const row = el(box, 'a', '', 'row')
      row.href = '/apps/' + encodeURIComponent(app.id)
      appIcon(row, app, 'app-ico')
      const main = el(row, 'div', '', 'main')
      el(main, 'b', app.title)
      sourcesLine(el(main, 'span', '', 'app-sources'), app)
    }
    if (!apps.length)
      el(box, 'div', 'No apps yet. Ask your AI: “Use Callgeist to build me an app that…”', 'row empty-row')
  } catch {
    box.replaceChildren(el(null, 'div', 'Apps could not be loaded.', 'row empty-row'))
  }
}

// Public servers to try: one click adds a server that needs no sign-in.
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
function addPublic(server: PublicServer, button: HTMLButtonElement) {
  const taken = new Set(Object.keys(discovery?.providers ?? {}))
  let prefix = server.prefix
  for (let n = 2; taken.has(prefix); n++) prefix = server.prefix + '-' + n
  button.disabled = true
  button.textContent = 'Adding…'
  post<{ redirect?: string }>('/connections/update', { action: 'connect', url: server.url, prefix })
    .then(({ redirect }) =>
      location.assign(redirect || '/connections?' + new URLSearchParams({ status: 'connected', prefix })),
    )
    .catch((e) => {
      toast(errorText(e), true)
      button.disabled = false
      button.textContent = 'Add'
    })
}
function showPublicServers(mine: [string, Provider][]) {
  const has = (server: PublicServer) => mine.some(([, p]) => sameUrl(p.url, server.url))
  const grid = $('#tryList')
  grid.replaceChildren()
  for (const server of publicServers) {
    const added = has(server)
    const card = el(grid, 'div', '', 'try-card' + (added ? ' added' : ''))
    const top = el(card, 'div', '', 'top')
    serverIcon(top, server.prefix, server.url)
    el(top, 'b', server.name)
    if (added) el(top, 'span', 'Added', 'badge ok')
    else {
      const add = el(top, 'button', 'Add', 'btn sm outline')
      add.onclick = () => addPublic(server, add)
    }
    el(card, 'p', server.what)
    const ask = el(card, 'button', server.ask, 'ask')
    ask.title = 'Copy'
    ask.onclick = () => {
      navigator.clipboard?.writeText(server.ask).catch(() => {})
      toast('Copied. Paste it into your AI.')
    }
  }
  const quick = $('#tryQuick')
  quick.replaceChildren()
  for (const server of publicServers) {
    const chip = el(quick, 'button', server.name)
    chip.type = 'button'
    if (has(server)) {
      chip.disabled = true
      chip.title = 'Already added'
    } else chip.onclick = () => addPublic(server, chip)
  }
}

async function disconnect(prefix: string) {
  if (!confirm('Disconnect ' + titleOf(prefix) + '? Apps that use it stop working until you connect it again.')) return
  try {
    await post('/connections/update', { action: 'disconnect', prefix })
    location.assign('/connections?' + new URLSearchParams({ status: 'disconnected', prefix }))
  } catch (e) {
    toast(errorText(e), true)
  }
}

const endpoint = $<HTMLInputElement>('#endpoint')
const prefixInput = $<HTMLInputElement>('#prefix')
const clientId = $<HTMLInputElement>('#clientId')
$('#callback').textContent = location.origin + '/connections/callback'
// "Add server" is on every page: paste a link, or ask the AI to move existing servers.
function openAdd() {
  closeDialogs()
  $('#connectError').textContent = ''
  $<HTMLFormElement>('#connectForm').reset()
  prefixEdited = false
  if (!$('#tryQuick').children.length)
    loadDiscovery()
      .then((d) => showPublicServers(connected(d)))
      .catch(() => {})
  $<HTMLDialogElement>('#connectDialog').showModal()
}
function closeDialogs() {
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close()
}
for (const button of document.querySelectorAll<HTMLElement>('[data-open-add]')) button.onclick = openAdd
$('#copyAsk').onclick = () => copy($('#copyAsk'), $('#moveAsk').textContent!)

// "Name: value" lines, as typed in the Add and Edit dialogs.
function parseHeaders(text: string) {
  const headers: Record<string, string> = {}
  for (const line of text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)) {
    const colon = line.indexOf(':')
    if (colon < 1) throw Error('Write headers as Name: value, one per line.')
    headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim()
  }
  return headers
}

async function connect(url: string, prefix: string, client?: string) {
  $<HTMLButtonElement>('#connect').disabled = true
  $('#connectError').textContent = ''
  try {
    const headers = parseHeaders($<HTMLTextAreaElement>('#headers').value)
    const { redirect } = await post<{ redirect?: string }>('/connections/update', {
      action: 'connect',
      url,
      prefix,
      clientId: client,
      headers: Object.keys(headers).length ? headers : undefined,
    })
    location.assign(redirect || '/connections?' + new URLSearchParams({ status: 'connected', prefix }))
  } catch (e) {
    $('#connectError').textContent = errorText(e)
    $<HTMLButtonElement>('#connect').disabled = false
  }
}
// The short name comes from the link (mcp.linear.app -> linear) until the person edits it.
function nameFor(link: string) {
  let host
  try {
    host = new URL(link).hostname.toLowerCase()
  } catch {
    return ''
  }
  const labels = host.split('.')
  const generic = ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']
  const main =
    labels.length > 2 && generic.includes(labels.at(-2)!)
      ? labels.at(-3)
      : labels.length > 1
        ? labels.at(-2)
        : labels[0]
  const base =
    (main ?? '')
      .replace(/[^a-z0-9-]/g, '')
      .replace(/^-+/, '')
      .slice(0, 24) || 'server'
  const taken = new Set(Object.keys(discovery?.providers ?? {}))
  let name = base
  for (let n = 2; taken.has(name); n++) name = base + '-' + n
  return name
}
let prefixEdited = false
prefixInput.addEventListener('input', () => {
  prefixEdited = prefixInput.value !== ''
})
endpoint.addEventListener('input', () => {
  if (!prefixEdited) prefixInput.value = nameFor(endpoint.value.trim())
})
// A field inside the closed "Advanced" section can't show its error, so open the section first.
for (const field of [prefixInput, clientId])
  field.addEventListener('invalid', () => {
    field.closest('details')?.setAttribute('open', '')
  })
$('#connectForm').onsubmit = (event) => {
  event.preventDefault()
  connect(endpoint.value.trim(), prefixInput.value, clientId.value.trim() || undefined)
}

// Edit a server: rename, another link, headers (API keys), or sign in again.
let editing = ''
let removedHeaders = new Set<string>()
async function openEdit(prefix: string) {
  try {
    const settings = await (await fetch('/connections/settings?' + new URLSearchParams({ prefix }))).json()
    if (settings.error) throw Error(settings.error)
    editing = prefix
    removedHeaders = new Set()
    $<HTMLFormElement>('#editForm').reset()
    $('#editError').textContent = ''
    $('#editTitle').textContent = titleOf(prefix)
    const name = $<HTMLInputElement>('#editName')
    name.value = settings.name
    const example = () => ($('#editExample').textContent = (name.value || prefix) + '__')
    name.oninput = example
    example()
    $<HTMLInputElement>('#editUrl').value = settings.url
    const list = $('#editHeaders')
    list.replaceChildren()
    for (const header of settings.headers as string[]) {
      const row = el(list, 'div', '', 'header-row')
      el(row, 'code', header + ': ••••••')
      const remove = el(row, 'button', 'Remove', 'btn sm outline')
      remove.type = 'button'
      remove.onclick = () => {
        removedHeaders.add(header)
        row.remove()
      }
    }
    $<HTMLDialogElement>('#editDialog').showModal()
  } catch (e) {
    toast(errorText(e), true)
  }
}
$('#editForm').onsubmit = async (event) => {
  event.preventDefault()
  const save = $<HTMLButtonElement>('#editSave')
  save.disabled = true
  $('#editError').textContent = ''
  try {
    const headers: Record<string, string | null> = parseHeaders($<HTMLTextAreaElement>('#editNewHeaders').value)
    for (const name of removedHeaders) if (!(name in headers)) headers[name] = null
    const name = $<HTMLInputElement>('#editName').value.trim()
    const { redirect } = await post<{ redirect?: string }>('/connections/update', {
      action: 'edit',
      prefix: editing,
      name,
      url: $<HTMLInputElement>('#editUrl').value.trim(),
      headers: Object.keys(headers).length ? headers : undefined,
      signIn: $<HTMLInputElement>('#editSignIn').checked,
    })
    location.assign(redirect || '/connections?' + new URLSearchParams({ status: 'saved', prefix: name }))
  } catch (e) {
    $('#editError').textContent = errorText(e)
    save.disabled = false
  }
}

// ---------- Settings ----------

// Passkeys of this account: one row each, with Remove; "Add passkey" saves one on this device.
async function refreshAccount() {
  const response = await fetch('/account/info')
  if (response.ok) account = await response.json()
}
// Account keys of this account: listed by their first letters, each with Remove.
// Every way to log in: keys, passkeys and linked logins (Google). The last one can't go.
const loginTotal = () => (account.keys ?? []).length + (account.passkeys ?? []).length + (account.linked ?? []).length

function showGoogle() {
  const row = $('#googleRow')
  row.hidden = !account.providers?.google
  if (row.hidden) return
  const linked = account.linked?.find((l) => l.provider === 'google')
  const button = $<HTMLButtonElement>('#googleButton')
  button.disabled = false
  button.title = ''
  if (linked) {
    $('#googleInfo').textContent = 'Linked ' + when(linked.createdAt) + '. Log in with your Google account.'
    button.textContent = 'Remove Google'
    if (loginTotal() <= 1) {
      button.disabled = true
      button.title = 'Your last way to log in. Add a passkey or a key first.'
    }
    button.onclick = async () => {
      if (!confirm('Remove Google login? You can link it again later.')) return
      try {
        await post('/api/auth/unlink-account', { providerId: 'google' })
        await refreshAccount()
        showKeys()
        showPasskeys()
        toast('Google login removed')
      } catch (e) {
        toast(errorText(e), true)
      }
    }
  } else {
    $('#googleInfo').textContent = 'Log in with your Google account too. Callgeist keeps no email.'
    button.textContent = 'Link Google'
    button.onclick = async () => {
      try {
        const { url } = await post<{ url: string }>('/api/auth/link-social', {
          provider: 'google',
          callbackURL: '/settings?linked=google',
          errorCallbackURL: '/settings',
        })
        location.href = url
      } catch (e) {
        toast(errorText(e), true)
      }
    }
  }
}

function showKeys() {
  const rows = $('#keyRows')
  rows.replaceChildren()
  const keys = account.keys ?? []
  const logins = loginTotal()
  for (const key of keys) {
    const row = el(rows, 'div', '', 'row sub')
    const main = el(row, 'div', '', 'main')
    el(main, 'b', key.label, 'mono')
    el(
      main,
      'span',
      'Added ' + when(key.createdAt) + (key.lastUsed ? ' · last used ' + when(key.lastUsed) : ' · not used yet'),
    )
    const remove = el(row, 'button', 'Remove key', 'btn sm outline')
    if (logins <= 1) {
      remove.disabled = true
      remove.title = 'Your last way to log in. Add a passkey or another key first.'
    }
    remove.onclick = async () => {
      if (!confirm('Remove key ' + key.label + '? It stops working right away.')) return
      try {
        await post('/account/keys/remove', { id: key.id })
        await refreshAccount()
        showKeys()
        showPasskeys()
        toast('Key removed')
      } catch (e) {
        toast(errorText(e), true)
      }
    }
  }
  showGoogle()
}

function showPasskeys() {
  const rows = $('#passkeyRows')
  rows.replaceChildren()
  const keys = account.passkeys ?? []
  $('#passkeyInfo').textContent = keys.length
    ? `${keys.length} saved. Log in with Touch ID, Face ID or Windows Hello.`
    : 'Log in with Touch ID, Face ID or Windows Hello instead of a key.'
  const logins = loginTotal()
  for (const key of keys) {
    const row = el(rows, 'div', '', 'row sub')
    const main = el(row, 'div', '', 'main')
    el(main, 'b', key.name || 'Passkey')
    el(main, 'span', (key.backedUp ? 'Synced' : 'This device only') + ' · added ' + when(key.createdAt))
    const remove = el(row, 'button', 'Remove passkey', 'btn sm outline')
    if (logins <= 1) {
      remove.disabled = true
      remove.title = 'Your last way to log in. Add an account key or another passkey first.'
    }
    remove.onclick = async () => {
      if (!confirm('Remove this passkey? It stops working right away.')) return
      try {
        await deletePasskey(key.id)
        await refreshAccount()
        showPasskeys()
        showKeys()
        toast('Passkey removed')
      } catch (e) {
        toast(errorText(e), true)
      }
    }
  }
  const add = $('#addPasskeySetting')
  add.hidden = !passkeysWork()
  add.onclick = async () => {
    try {
      const saved = await addPasskey('Callgeist ' + account.account)
      if (!saved) return
      await refreshAccount()
      showPasskeys()
      toast('Passkey saved')
    } catch (e) {
      toast(errorText(e), true)
    }
  }
}

function showSettings() {
  const url = account.mcpUrl
  $('#mcpUrl').textContent = url
  $('#copyUrl').onclick = () => copy($('#copyUrl'), url)
  $('#commands').textContent =
    'claude mcp add --transport http callgeist ' + url + '\n\ncodex mcp add callgeist --url ' + url
  $('#cliCommands').textContent =
    'claude mcp add --transport http callgeist ' +
    url +
    '\n\ncodex mcp add callgeist --url ' +
    url +
    '\ncodex mcp login callgeist\n\ngemini mcp add --transport http callgeist ' +
    url
  for (const [id, key] of [
    ['#installCursor', 'cursor'],
    ['#installVscode', 'vscode'],
    ['#installLmstudio', 'lmstudio'],
    ['#installGoose', 'goose'],
  ])
    $<HTMLAnchorElement>(id).href = account.installLinks[key]
  for (const tab of document.querySelectorAll<HTMLElement>('[data-tab]')) {
    tab.onclick = () => {
      for (const other of document.querySelectorAll('[data-tab]'))
        other.setAttribute('aria-selected', String(other === tab))
      for (const panel of document.querySelectorAll<HTMLElement>('[data-panel]'))
        panel.hidden = panel.dataset.panel !== tab.dataset.tab
    }
  }
  $('#accountId').textContent = account.account + ' · created ' + when(account.createdAt)
  showPasskeys()
  showKeys()
  // Back from Google (Link Google in Settings).
  const query = new URLSearchParams(location.search)
  if (query.get('linked') === 'google') toast('Google is linked. You can log in with it now.')
  const error = query.get('error')
  if (error)
    toast(
      error === 'account_already_linked_to_different_user'
        ? 'That Google account belongs to another Callgeist account. Log in with it there and use Merge accounts.'
        : 'Linking Google did not work. Try again.',
      true,
    )
  if (query.size) history.replaceState(null, '', '/settings')

  const list = $('#clientList')
  list.replaceChildren()
  if (!account.clients.length)
    el(list, 'div', 'None yet. Add your link to Claude, ChatGPT or Codex above.', 'row empty-row')
  for (const client of account.clients) {
    const row = el(list, 'div', '', 'row')
    aiIcon(row, client.name)
    const main = el(row, 'div', '', 'main')
    el(main, 'b', client.name)
    el(main, 'span', client.lastUsed ? 'Last used ' + when(client.lastUsed) : 'Allowed ' + when(client.allowedAt))
    const remove = el(row, 'button', 'Remove access', 'btn sm outline')
    remove.onclick = async () => {
      if (!confirm('Remove access for ' + client.name + '? It has to ask you again to use Callgeist.')) return
      try {
        await post('/account/clients/remove', { id: client.id })
        account.clients = account.clients.filter((c) => c.id !== client.id)
        showSettings()
        toast('Access removed')
      } catch (e) {
        toast(errorText(e), true)
      }
    }
  }

  $('#signOut').onclick = () => fetch('/api/auth/sign-out', { method: 'POST' }).then(() => location.assign('/'))

  $('#addKey').onclick = async () => {
    try {
      const { key } = await post<{ key: string }>('/account/keys/add')
      $('#newKey').textContent = key
      $('#copyNewKey').onclick = () => copy($('#copyNewKey'), key)
      $<HTMLDialogElement>('#keyDialog').showModal()
      await refreshAccount()
      showKeys()
    } catch (e) {
      toast(errorText(e), true)
    }
  }

  $('#openMerge').onclick = () => {
    $('#mergeError').textContent = ''
    $<HTMLInputElement>('#mergeKey').value = ''
    $<HTMLDialogElement>('#mergeDialog').showModal()
  }
  $('#mergeForm').onsubmit = async (event) => {
    event.preventDefault()
    try {
      const moved = await post<{ servers: number; apps: number; passkeys: number; renamed: string[] }>(
        '/account/merge',
        { key: $<HTMLInputElement>('#mergeKey').value.trim() },
      )
      $<HTMLDialogElement>('#mergeDialog').close()
      await refreshAccount()
      showSettings()
      const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's')
      toast(
        'Merged: ' +
          [count(moved.servers, 'server'), count(moved.apps, 'app'), count(moved.passkeys, 'passkey')].join(', ') +
          (moved.renamed.length ? '. Renamed ' + moved.renamed.join(', ') : ''),
      )
    } catch (e) {
      $('#mergeError').textContent = errorText(e)
    }
  }

  $('#openDelete').onclick = () => {
    $('#deleteError').textContent = ''
    $<HTMLInputElement>('#deleteAccount').value = ''
    $('#deleteAccountId').textContent = account.account
    $<HTMLDialogElement>('#deleteDialog').showModal()
  }
  $('#deleteForm').onsubmit = async (event) => {
    event.preventDefault()
    try {
      await post('/account/delete', { account: $<HTMLInputElement>('#deleteAccount').value.trim() })
      location.assign('/')
    } catch (e) {
      $('#deleteError').textContent = errorText(e)
    }
  }
}
