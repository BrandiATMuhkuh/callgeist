// Settings, the account itself: sign out, merge another account into this one, delete it.
import { post } from '../api.ts'
import { $ } from '../../shared/dom.ts'
import { errorText, toast } from '../ui.ts'
import { refreshAccount, state } from '../state.ts'
import { showSettings } from './settings.ts'

const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's')

export function wireAccount() {
  $('#signOut').onclick = () => fetch('/api/auth/sign-out', { method: 'POST' }).then(() => location.assign('/'))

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
    $('#deleteAccountId').textContent = state.account.account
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
