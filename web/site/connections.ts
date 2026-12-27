// The Connections page: the hub at a glance, the user's servers, recent apps, servers to try.
import { openAdd } from './add-server.ts'
import { post } from './api.ts'
import { appIcon, listApps, sourcesLine } from './app-summary.ts'
import { $, el } from '../shared/dom.ts'
import { copy, errorText, toast } from './ui.ts'
import { openEdit } from './edit-server.ts'
import { aiIcon, serverIcon, titleOf } from './icons.ts'
import { wire } from './landing.ts'
import { connected, loadDiscovery, state } from './state.ts'
import { showPublicServers } from './try-servers.ts'

export async function showConnections() {
  const { account } = state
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
  statusToast()
}

// Back from adding, editing or signing in to a server: say how it went.
function statusToast() {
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

async function showRecentApps() {
  const box = $('#recentApps')
  try {
    const apps = await listApps()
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

async function disconnect(prefix: string) {
  if (!confirm('Disconnect ' + titleOf(prefix) + '? Apps that use it stop working until you connect it again.')) return
  try {
    await post('/connections/update', { action: 'disconnect', prefix })
    location.assign('/connections?' + new URLSearchParams({ status: 'disconnected', prefix }))
  } catch (e) {
    toast(errorText(e), true)
  }
}
