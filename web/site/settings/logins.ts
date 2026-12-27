// Settings, ways to log in: account keys, passkeys and Google. Each can go except the last one.
import { addPasskey, deletePasskey, passkeysWork } from '../../shared/passkeys.ts'
import { post } from '../api.ts'
import { $, el } from '../../shared/dom.ts'
import { copy, errorText, toast, when } from '../ui.ts'
import { loginTotal, refreshAccount, state } from '../state.ts'

function showGoogle() {
  const { account } = state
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

// Account keys of this account: listed by their first letters, each with Remove.
export function showKeys() {
  const rows = $('#keyRows')
  rows.replaceChildren()
  const keys = state.account.keys ?? []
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

// Passkeys of this account: one row each, with Remove; "Add passkey" saves one on this device.
export function showPasskeys() {
  const rows = $('#passkeyRows')
  rows.replaceChildren()
  const keys = state.account.passkeys ?? []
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
      const saved = await addPasskey('Callgeist ' + state.account.account)
      if (!saved) return
      await refreshAccount()
      showPasskeys()
      toast('Passkey saved')
    } catch (e) {
      toast(errorText(e), true)
    }
  }
}

// "Add key" makes a new account key and shows it once.
export function wireAddKey() {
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
}
