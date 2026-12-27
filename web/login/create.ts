// Create an account: the server makes an account key (and, with a passkey, saves one too);
// the key is shown once, to copy or download, before going on.
import { addPasskey, passkeysWork } from '../shared/passkeys.ts'
import { $ } from '../shared/dom.ts'
import { login, post } from './session.ts'

let key: string
// The account key is made on the server; a passkey account gets one too, as its recovery key.
async function newAccount(button: HTMLButtonElement) {
  button.disabled = true
  $('#createError').textContent = ''
  try {
    ;({ key } = await post<{ key: string }>('/account/create', {}))
    $('#newKey').textContent = key
    return true
  } catch (e) {
    $('#createError').textContent = e instanceof Error ? e.message : String(e)
    button.disabled = false
    return false
  }
}
function showKey(mode: 'key' | 'recovery' | 'no-passkey') {
  $('#createView').hidden = true
  $('#keyView').hidden = false
  if (mode === 'recovery') {
    $('#keyTitle').textContent = 'Passkey saved'
    $('#keyIntro').textContent =
      'From now on you log in with Touch ID. This is your recovery key, for a new device or if the passkey is lost. It is shown only once.'
    $('#keyNote').hidden = true
    $('#savedLabel').hidden = true
    $<HTMLInputElement>('#saved').required = false
    $<HTMLButtonElement>('#continue').disabled = false
  } else if (mode === 'no-passkey') {
    $('#keyNote').textContent = 'No passkey was saved. You can add one later in Settings.'
  }
}

export function wireCreate() {
  $('#create').onclick = async () => {
    if (await newAccount($<HTMLButtonElement>('#create'))) showKey('key')
  }
  if (passkeysWork()) {
    $('#createPasskeyChoice').hidden = false
    $('#create').classList.add('outline')
    $('#createPasskey').onclick = async () => {
      if (!(await newAccount($<HTMLButtonElement>('#createPasskey')))) return
      try {
        await post('/account/login', { key }) // signed in without leaving the page, so the passkey can be added
        const saved = await addPasskey('Callgeist ' + key.split('_')[1])
        showKey(saved ? 'recovery' : 'no-passkey')
      } catch (e) {
        showKey('no-passkey')
        $('#keyNote').textContent = (e instanceof Error ? e.message : String(e)) + ' Log in with this key instead.'
      }
    }
  }
  $('#copy').onclick = async () => {
    await navigator.clipboard.writeText(key)
    $('#copy').textContent = 'Copied'
  }
  $('#download').onclick = () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([`Callgeist account key\n\n${key}\n\nLog in at ${location.origin}/login\n`], { type: 'text/plain' }),
    )
    link.download = 'callgeist-account-key.txt'
    link.click()
    URL.revokeObjectURL(link.href)
  }
  $('#saved').onchange = () => {
    $<HTMLButtonElement>('#continue').disabled = !$<HTMLInputElement>('#saved').checked
  }
  $('#keyView').onsubmit = async (event) => {
    event.preventDefault()
    try {
      await login(key)
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }
}
