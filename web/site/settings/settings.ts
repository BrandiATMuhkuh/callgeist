// The Settings page: the MCP link and how to add it to each AI, and everything about the account.
import { $ } from '../../shared/dom.ts'
import { copy, toast, when } from '../ui.ts'
import { state } from '../state.ts'
import { showClients } from './clients.ts'
import { showKeys, showPasskeys } from './logins.ts'

export function showSettings() {
  const { account } = state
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
  $('#accountId').textContent = account.account + ' · created ' + when(account.createdAt)
  showPasskeys()
  showKeys()
  linkedToast()
  showClients()
}

// Back from Google (Link Google in Settings).
function linkedToast() {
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
}

// One tab per kind of AI client; each shows its own how-to panel.
export function wireTabs() {
  for (const tab of document.querySelectorAll<HTMLElement>('[data-tab]')) {
    tab.onclick = () => {
      for (const other of document.querySelectorAll('[data-tab]'))
        other.setAttribute('aria-selected', String(other === tab))
      for (const panel of document.querySelectorAll<HTMLElement>('[data-panel]'))
        panel.hidden = panel.dataset.panel !== tab.dataset.tab
    }
  }
}
