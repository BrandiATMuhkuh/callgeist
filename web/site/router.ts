// Who is looking, and which page the path asks for. One HTML page serves /, /connections,
// /apps, /apps/:id and /settings; the landing page stays at / for everyone.
import { showApp } from './app-host.ts'
import { showApps } from './apps.ts'
import { showConnections } from './connections.ts'
import { $ } from '../shared/dom.ts'
import { errorText, toast } from './ui.ts'
import { showSettings } from './settings/settings.ts'
import { state } from './state.ts'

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
  state.account = await response.json()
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

export function route() {
  start().catch((e) => {
    document.body.classList.remove('loading')
    toast(errorText(e), true)
  })
}
