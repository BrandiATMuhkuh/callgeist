// Settings, AI clients: each AI allowed to use Callgeist, with Remove access.
import { post } from '../api.ts'
import { $, el } from '../../shared/dom.ts'
import { errorText, toast, when } from '../ui.ts'
import { aiIcon } from '../icons.ts'
import { state } from '../state.ts'

export function showClients() {
  const { account } = state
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
        state.account.clients = state.account.clients.filter((c) => c.id !== client.id)
        showClients()
        toast('Access removed')
      } catch (e) {
        toast(errorText(e), true)
      }
    }
  }
}
