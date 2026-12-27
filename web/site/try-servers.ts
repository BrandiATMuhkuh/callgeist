// Public servers to try: one click adds a server that needs no sign-in.
import { publicServers } from '../../shared/public-servers.ts'
import { post } from './api.ts'
import { $, el } from '../shared/dom.ts'
import { errorText, toast } from './ui.ts'
import { serverIcon } from './icons.ts'
import { state } from './state.ts'
import type { Provider, PublicServer } from './types.ts'

const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '')
function addPublic(server: PublicServer, button: HTMLButtonElement) {
  const taken = new Set(Object.keys(state.discovery?.providers ?? {}))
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

// Cards on the Connections page, and quick chips in the Add server dialog.
export function showPublicServers(mine: [string, Provider][]) {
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
