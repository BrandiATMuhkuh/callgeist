// The Add server dialog: paste a link (with optional headers, name, client ID), or try a public server.
import { post } from './api.ts'
import { $ } from '../shared/dom.ts'
import { closeDialogs, copy, errorText } from './ui.ts'
import { parseHeaders } from './headers.ts'
import { connected, loadDiscovery, state } from './state.ts'
import { showPublicServers } from './try-servers.ts'

const endpoint = $<HTMLInputElement>('#endpoint')
const prefixInput = $<HTMLInputElement>('#prefix')
const clientId = $<HTMLInputElement>('#clientId')
let prefixEdited = false

// "Add server" is on every page: paste a link, or ask the AI to move existing servers.
export function openAdd() {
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
  const taken = new Set(Object.keys(state.discovery?.providers ?? {}))
  let name = base
  for (let n = 2; taken.has(name); n++) name = base + '-' + n
  return name
}

export function wireAddServer() {
  $('#callback').textContent = location.origin + '/connections/callback'
  for (const button of document.querySelectorAll<HTMLElement>('[data-open-add]')) button.onclick = openAdd
  $('#copyAsk').onclick = () => copy($('#copyAsk'), $('#moveAsk').textContent!)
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
}
