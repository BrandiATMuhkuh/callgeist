// The signed-in app (Apps, Tools, Settings) and the landing page for visitors.
// One HTML page; the path picks what is shown.
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'
import { hostTheme, hostStyles } from './host-style.js'
import { wire } from './landing.js'
import { passkeysWork, addPasskey, deletePasskey } from './passkeys.js'
import { publicServers } from './public-servers.js'

const $ = selector => document.querySelector(selector)
const pretty = name => name ? name.charAt(0).toUpperCase() + name.slice(1) : ''

function el(parent, tag, text, className) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  parent?.append(node)
  return node
}

function toast(text, bad = false) {
  document.querySelector('.toast')?.remove()
  const node = el(document.body, 'div', text, 'toast' + (bad ? ' bad' : ''))
  setTimeout(() => node.remove(), 3200)
}

// "today, 13:13" · "yesterday, 09:02" · "3 Dec" · "3 Dec 2025"
function when(value) {
  const date = new Date(value)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 864e5)
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  if (days === 0) return 'today, ' + time
  if (days === 1) return 'yesterday, ' + time
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(!sameYear && { year: 'numeric' }) })
}

async function copy(button, text) {
  await navigator.clipboard.writeText(text)
  const label = button.textContent
  button.textContent = 'Copied'
  setTimeout(() => { button.textContent = label }, 1500)
}

async function post(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error ?? response.statusText)
  return data
}

async function call(params) {
  const response = await fetch('/call', { method: 'POST', body: JSON.stringify(params) })
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
async function tool(name, args = {}) {
  const result = await call({ name, arguments: args })
  if (result.isError) throw Error(result.content?.[0]?.text ?? 'Failed')
  return result
}

for (const close of document.querySelectorAll('[data-close]')) close.onclick = () => close.closest('dialog').close()

// ---------- Start: who is this, which page ----------

let discovery // { providers, failures, tools, mcpUrl }
let account   // { account, createdAt, mcpUrl, clients }

async function start() {
  const response = await fetch('/account/info')
  if (response.status === 401) {
    if (location.pathname !== '/') return location.replace('/login?' + new URLSearchParams({ login: '', next: location.pathname + location.search }))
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
  try { localStorage.setItem('callgeist-has-account', '1') } catch {}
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
  for (const link of document.querySelectorAll('#appNav a')) {
    if (link.dataset.page === (page === 'app' ? 'apps' : page)) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  if (page === 'apps') await showApps()
  if (page === 'app') await showApp(decodeURIComponent(app[1]))
  if (page === 'connections') await showConnections()
  if (page === 'settings') showSettings()
}

start().catch(e => { document.body.classList.remove('loading'); toast(e.message, true) })

// The tool list comes from the user's own MCP connection (it reaches every connected service).
async function loadDiscovery(fresh = false) {
  if (discovery && !fresh) return discovery
  const response = await fetch('/app')
  if (!response.ok) throw Error(await response.text())
  const data = await response.json()
  discovery = { ...data, providers: data.providers ?? {}, failures: data.failures ?? {} }
  return discovery
}
const connected = d => Object.entries(d.providers).filter(([, p]) => p.url)

// ---------- Apps ----------

const titleOf = prefix => publicServers.find(p => p.prefix === prefix)?.name ?? pretty(prefix)

async function showApps() {
  const grid = $('#appGrid')
  $('#appsError').textContent = ''
  try {
    const apps = JSON.parse((await tool('list_apps')).content[0].text)
    grid.replaceChildren()
    $('#noApps').hidden = apps.length > 0
    for (const app of apps) {
      const card = el(grid, 'a', '', 'card app-card')
      card.href = '/apps/' + encodeURIComponent(app.id)
      el(card, 'div', app.title.trim().charAt(0).toUpperCase(), 'icon')
      el(card, 'h3', app.title)
      sourcesLine(el(card, 'p', '', 'uses app-sources'), app)
    }
  } catch (e) { $('#appsError').textContent = e.message }
}

let activeBridge
async function showApp(id) {
  const view = $('#appView')
  $('#appError').textContent = ''
  $('#appTitle').textContent = ''
  view.replaceChildren()
  try {
    const d = await loadDiscovery()
    const initial = await tool('open_app', { id })
    const definition = JSON.parse(initial.content[0].text)
    $('#appTitle').textContent = definition.title
    document.title = definition.title + ' · Callgeist'
    const uri = d.tools.find(t => t.name === 'open_app')._meta.ui.resourceUri
    const response = await fetch('/read', { method: 'POST', body: JSON.stringify({ uri }) })
    if (!response.ok) throw Error(await response.text())
    const [resource] = await response.json()
    await activeBridge?.close()
    const frame = document.createElement('iframe')
    frame.sandbox = 'allow-scripts'
    frame.title = definition.title
    view.replaceChildren(frame)
    const bridge = new AppBridge(null, { name: 'callgeist', version: '1' }, { serverTools: {} }, { hostContext: { theme: hostTheme, styles: hostStyles } })
    activeBridge = bridge
    bridge.oncalltool = params => {
      // Apps may call any proxied tool, through standard MCP Apps tools/call.
      if (params.name.includes('__') || params.name === 'search_tools') {
        return call({ name: 'call_app_tool', arguments: { id: definition.id, name: params.name, arguments: params.arguments ?? {} } })
      }
      if (!['run_app_panel', 'get_app_html', 'call_app_tool'].includes(params.name) || params.arguments?.id !== definition.id) throw Error('Invalid app call: ' + params.name)
      return call(params)
    }
    bridge.onsizechange = ({ height }) => { if (height) frame.style.height = (height + 12) + 'px' }
    bridge.oninitialized = async () => {
      await bridge.sendToolInput({ arguments: { id: definition.id } })
      await bridge.sendToolResult(initial)
    }
    await bridge.connect(new PostMessageTransport(frame.contentWindow, frame.contentWindow))
    frame.srcdoc = resource.text
  } catch (e) { $('#appError').textContent = e.message }
}

// ---------- Connections ----------

// The logo of a well-known AI client (Claude, ChatGPT, Codex…); a letter for others.
const aiBrands = [[/claude code/i, 'claude-code'], [/claude/i, 'claude'], [/codex/i, 'codex'], [/chatgpt|openai/i, 'chatgpt'], [/cursor/i, 'cursor'], [/visual studio code|vs ?code/i, 'vscode'], [/gemini/i, 'gemini'], [/copilot/i, 'copilot']]
function aiIcon(parent, name, className = 'ico') {
  const brand = aiBrands.find(([pattern]) => pattern.test(name))?.[1]
  const box = el(parent, 'span', brand ? '' : name.trim().charAt(0).toUpperCase(), className + (brand ? ' brand-ico' : ''))
  if (brand) { const img = new Image(); img.alt = ''; img.src = '/brand/' + brand + '.svg'; box.append(img) }
  return box
}

// A server's icon, fetched by Callgeist (/server-icon/<host>); a letter until it loads.
function serverIcon(parent, prefix, url) {
  const box = el(parent, 'span', titleOf(prefix).charAt(0), 'ico')
  const img = new Image()
  img.alt = ''
  img.onload = () => { if (img.naturalWidth > 1) box.replaceChildren(img) }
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
    const toolCount = prefix => (d.tools ?? []).filter(t => t.name.startsWith(prefix + '__')).length
    const failures = Object.keys(d.failures)

    // The picture: AIs with access -> Callgeist -> servers.
    const ai = $('#flowAi'), servers = $('#flowServers')
    ai.replaceChildren(ai.firstElementChild); servers.replaceChildren(servers.firstElementChild)
    for (const client of account.clients.slice(0, 5)) {
      const chip = el(ai, 'div', '', 'chip')
      aiIcon(chip, client.name)
      chip.title = client.name
      el(chip, 'span', client.name.replace(/\s*\(.*\)$/, ''))
    }
    if (!account.clients.length) {
      const add = el(ai, 'a', '+ Add your AI', 'chip ghost'); add.href = '/settings'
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

    $('#statServers').textContent = mine.length
    $('#statTools').textContent = (d.tools ?? []).filter(t => t.name.includes('__')).length
    $('#statAi').textContent = account.clients.length

    for (const [prefix, provider] of mine) {
      const row = el(list, 'div', '', 'row')
      serverIcon(row, prefix, provider.url)
      const main = el(row, 'div', '', 'main')
      el(main, 'b', titleOf(prefix))
      el(main, 'span', new URL(provider.url).host)
      if (d.failures[prefix]) el(row, 'span', 'Error', 'badge bad')
      else el(row, 'span', toolCount(prefix) + ' tools', 'meta')
      el(row, 'button', 'Disconnect', 'btn sm ghost').onclick = () => disconnect(prefix)
    }
    for (const prefix of failures.filter(p => !mine.some(([m]) => m === p))) {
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
    const done = (account.clients.length > 0) + (mine.length > 0)
    $('#stepAi').classList.toggle('done', account.clients.length > 0)
    $('#stepTools').classList.toggle('done', mine.length > 0)
    $('#start').hidden = done === 2
    requestAnimationFrame(() => { $('#progressBar').style.width = (done / 2 * 100) + '%' })
  } catch (e) { $('#toolsLoading').textContent = e.message }

  const query = new URLSearchParams(location.search)
  const name = titleOf(query.get('prefix') ?? '')
  const status = query.get('status')
  if (status === 'connected') toast(name + ' is connected. You can go back to your AI.')
  if (status === 'disconnected') toast(name + ' is disconnected')
  if (status === 'cancelled') toast('Sign-in was cancelled', true)
  if (status === 'failed') toast('Sign-in failed. Please try again.', true)
  if (status === 'expired') toast('That sign-in link expired. Ask your AI to add the server again.', true)
  if (query.size) history.replaceState(null, '', '/connections')
}

// "Uses" line of an app: each server it calls, with that server's logo.
async function sourcesLine(line, app) {
  const prefixes = [...new Set(app.tools.filter(t => t.includes('__')).map(t => t.split('__')[0]))]
  if (!prefixes.length) { line.textContent = 'Callgeist'; return }
  const urls = Object.fromEntries(connected(await loadDiscovery().catch(() => ({ providers: {} }))).map(([prefix, p]) => [prefix, p.url]))
  for (const prefix of prefixes) {
    const item = el(line, 'span', '', 'source')
    if (urls[prefix]) serverIcon(item, prefix, urls[prefix])
    el(item, 'span', titleOf(prefix))
  }
}

async function showRecentApps() {
  const box = $('#recentApps')
  try {
    const apps = JSON.parse((await tool('list_apps')).content[0].text)
    $('#statApps').textContent = apps.length
    box.replaceChildren()
    for (const app of apps.slice(0, 4)) {
      const row = el(box, 'a', '', 'row')
      row.href = '/apps/' + encodeURIComponent(app.id)
      el(row, 'span', app.title.trim().charAt(0).toUpperCase(), 'app-ico')
      const main = el(row, 'div', '', 'main')
      el(main, 'b', app.title)
      sourcesLine(el(main, 'span', '', 'app-sources'), app)
    }
    if (!apps.length) el(box, 'div', 'No apps yet. Ask your AI: “Use Callgeist to build me an app that…”', 'row empty-row')
  } catch { box.replaceChildren(el(null, 'div', 'Apps could not be loaded.', 'row empty-row')) }
}

// Public servers to try: one click adds a server that needs no sign-in.
const sameUrl = (a, b) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
function addPublic(server, button) {
  const taken = new Set(Object.keys(discovery?.providers ?? {}))
  let prefix = server.prefix
  for (let n = 2; taken.has(prefix); n++) prefix = server.prefix + '-' + n
  button.disabled = true
  button.textContent = 'Adding…'
  post('/connections/update', { action: 'connect', url: server.url, prefix })
    .then(({ redirect }) => location.assign(redirect || '/connections?' + new URLSearchParams({ status: 'connected', prefix })))
    .catch(e => { toast(e.message, true); button.disabled = false; button.textContent = 'Add' })
}
function showPublicServers(mine) {
  const has = server => mine.some(([, p]) => sameUrl(p.url, server.url))
  const grid = $('#tryList')
  grid.replaceChildren()
  for (const server of publicServers) {
    const added = has(server)
    const card = el(grid, 'div', '', 'try-card' + (added ? ' added' : ''))
    const top = el(card, 'div', '', 'top')
    serverIcon(top, server.prefix, server.url)
    el(top, 'b', server.name)
    if (added) el(top, 'span', 'Added', 'badge ok')
    else { const add = el(top, 'button', 'Add', 'btn sm outline'); add.onclick = () => addPublic(server, add) }
    el(card, 'p', server.what)
    const ask = el(card, 'button', server.ask, 'ask')
    ask.title = 'Copy'
    ask.onclick = () => { navigator.clipboard?.writeText(server.ask).catch(() => {}); toast('Copied. Paste it into your AI.') }
  }
  const quick = $('#tryQuick')
  quick.replaceChildren()
  for (const server of publicServers) {
    const chip = el(quick, 'button', server.name)
    chip.type = 'button'
    if (has(server)) { chip.disabled = true; chip.title = 'Already added' }
    else chip.onclick = () => addPublic(server, chip)
  }
}

async function disconnect(prefix) {
  if (!confirm('Disconnect ' + titleOf(prefix) + '? Apps that use it stop working until you connect it again.')) return
  try {
    await post('/connections/update', { action: 'disconnect', prefix })
    location.assign('/connections?' + new URLSearchParams({ status: 'disconnected', prefix }))
  } catch (e) { toast(e.message, true) }
}

const endpoint = $('#endpoint')
const prefixInput = $('#prefix')
const clientId = $('#clientId')
$('#callback').textContent = location.origin + '/connections/callback'
// "Add server" is on every page: paste a link, or ask the AI to move existing servers.
function openAdd() {
  closeDialogs()
  $('#connectError').textContent = ''
  $('#connectForm').reset()
  prefixEdited = false
  if (!$('#tryQuick').children.length) loadDiscovery().then(d => showPublicServers(connected(d))).catch(() => {})
  $('#connectDialog').showModal()
}
function closeDialogs() { for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close() }
for (const button of document.querySelectorAll('[data-open-add]')) button.onclick = openAdd
$('#copyAsk').onclick = () => copy($('#copyAsk'), $('#moveAsk').textContent)

async function connect(url, prefix, client) {
  $('#connect').disabled = true
  $('#connectError').textContent = ''
  try {
    const { redirect } = await post('/connections/update', { action: 'connect', url, prefix, clientId: client })
    location.assign(redirect || '/connections?' + new URLSearchParams({ status: 'connected', prefix }))
  } catch (e) {
    $('#connectError').textContent = e.message
    $('#connect').disabled = false
  }
}
// The short name comes from the link (mcp.linear.app -> linear) until the person edits it.
function nameFor(link) {
  let host
  try { host = new URL(link).hostname.toLowerCase() } catch { return '' }
  const labels = host.split('.')
  const generic = ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']
  const main = labels.length > 2 && generic.includes(labels.at(-2)) ? labels.at(-3) : labels.length > 1 ? labels.at(-2) : labels[0]
  const base = (main ?? '').replace(/[^a-z0-9-]/g, '').replace(/^-+/, '').slice(0, 24) || 'server'
  const taken = new Set(Object.keys(discovery?.providers ?? {}))
  let name = base
  for (let n = 2; taken.has(name); n++) name = base + '-' + n
  return name
}
let prefixEdited = false
prefixInput.addEventListener('input', () => { prefixEdited = prefixInput.value !== '' })
endpoint.addEventListener('input', () => { if (!prefixEdited) prefixInput.value = nameFor(endpoint.value.trim()) })
// A field inside the closed "Advanced" section can't show its error, so open the section first.
for (const field of [prefixInput, clientId]) field.addEventListener('invalid', () => { field.closest('details')?.setAttribute('open', '') })
$('#connectForm').onsubmit = event => {
  event.preventDefault()
  connect(endpoint.value.trim(), prefixInput.value, clientId.value.trim() || undefined)
}

// ---------- Settings ----------

// Passkeys of this account: one row each, with Remove; "Add passkey" saves one on this device.
async function refreshAccount() {
  const response = await fetch('/account/info')
  if (response.ok) account = await response.json()
}
function showPasskeys() {
  const rows = $('#passkeyRows')
  rows.replaceChildren()
  const keys = account.passkeys ?? []
  $('#passkeyInfo').textContent = keys.length ? `${keys.length} saved. Log in with them instead of the key.` : 'Log in with Touch ID, Face ID or Windows Hello instead of the key.'
  for (const key of keys) {
    const row = el(rows, 'div', '', 'row sub')
    const main = el(row, 'div', '', 'main')
    el(main, 'b', key.name || 'Passkey')
    el(main, 'span', (key.backedUp ? 'Synced' : 'This device only') + ' · added ' + when(key.createdAt))
    const remove = el(row, 'button', 'Remove', 'btn sm ghost')
    remove.onclick = async () => {
      if (!confirm('Remove this passkey? You can still log in with your account key.')) return
      try { await deletePasskey(key.id); await refreshAccount(); showPasskeys(); toast('Passkey removed') } catch (e) { toast(e.message, true) }
    }
  }
  const add = $('#addPasskeySetting')
  add.hidden = !passkeysWork()
  add.onclick = async () => {
    try {
      const saved = await addPasskey('Callgeist ' + account.account)
      if (!saved) return
      await refreshAccount(); showPasskeys(); toast('Passkey saved')
    } catch (e) { toast(e.message, true) }
  }
}

function showSettings() {
  const url = account.mcpUrl
  $('#mcpUrl').textContent = url
  $('#copyUrl').onclick = () => copy($('#copyUrl'), url)
  $('#commands').textContent = 'claude mcp add --transport http callgeist ' + url + '\n\ncodex mcp add callgeist --url ' + url
  $('#cliCommands').textContent = 'claude mcp add --transport http callgeist ' + url + '\n\ncodex mcp add callgeist --url ' + url + '\ncodex mcp login callgeist\n\ngemini mcp add --transport http callgeist ' + url
  for (const [id, key] of [['#installCursor', 'cursor'], ['#installVscode', 'vscode'], ['#installLmstudio', 'lmstudio'], ['#installGoose', 'goose']]) $(id).href = account.installLinks[key]
  for (const tab of document.querySelectorAll('[data-tab]')) {
    tab.onclick = () => {
      for (const other of document.querySelectorAll('[data-tab]')) other.setAttribute('aria-selected', String(other === tab))
      for (const panel of document.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== tab.dataset.tab
    }
  }
  $('#accountId').textContent = account.account + ' · created ' + when(account.createdAt)
  showPasskeys()

  const list = $('#clientList')
  list.replaceChildren()
  if (!account.clients.length) el(list, 'div', 'None yet. Add your link to Claude, ChatGPT or Codex above.', 'row empty-row')
  for (const client of account.clients) {
    const row = el(list, 'div', '', 'row')
    aiIcon(row, client.name)
    const main = el(row, 'div', '', 'main')
    el(main, 'b', client.name)
    el(main, 'span', client.lastUsed ? 'Last used ' + when(client.lastUsed) : 'Allowed ' + when(client.allowedAt))
    const remove = el(row, 'button', 'Remove access', 'btn sm ghost')
    remove.onclick = async () => {
      if (!confirm('Remove access for ' + client.name + '? It has to ask you again to use Callgeist.')) return
      try {
        await post('/account/clients/remove', { id: client.id })
        account.clients = account.clients.filter(c => c.id !== client.id)
        showSettings()
        toast('Access removed')
      } catch (e) { toast(e.message, true) }
    }
  }

  $('#signOut').onclick = () => fetch('/api/auth/sign-out', { method: 'POST' }).then(() => location.assign('/'))

  $('#openRotate').onclick = () => {
    $('#rotateForm').hidden = false
    $('#rotateDone').hidden = true
    $('#rotateError').textContent = ''
    $('#rotateKey').value = ''
    $('#rotateDialog').showModal()
  }
  $('#rotateForm').onsubmit = async event => {
    event.preventDefault()
    try {
      const { key } = await post('/account/key', { key: $('#rotateKey').value.trim() })
      $('#newKey').textContent = key
      $('#copyNewKey').onclick = () => copy($('#copyNewKey'), key)
      $('#rotateForm').hidden = true
      $('#rotateDone').hidden = false
    } catch (e) { $('#rotateError').textContent = e.message }
  }

  $('#openDelete').onclick = () => {
    $('#deleteError').textContent = ''
    $('#deleteKey').value = ''
    $('#deleteDialog').showModal()
  }
  $('#deleteForm').onsubmit = async event => {
    event.preventDefault()
    try {
      await post('/account/delete', { key: $('#deleteKey').value.trim() })
      location.assign('/')
    } catch (e) { $('#deleteError').textContent = e.message }
  }
}
