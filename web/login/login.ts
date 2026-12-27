// Log in with an account key, or create an account. When an AI client (Claude, Codex…)
// sent the user here, its OAuth query is passed on so the sign-in continues to consent.
import { passkeysWork, logInWithPasskey, addPasskey } from '../shared/passkeys.ts'
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T
const params = new URLSearchParams(location.search)
const creating = params.has('new')
const wantsLogin = params.has('login')
params.delete('login')
// Only a page on this site: paths like /\evil.com lead to other sites, so compare origins.
const sameSite = (value: string | null) => {
  if (!value?.startsWith('/')) return null
  const url = new URL(value, location.origin)
  return url.origin === location.origin ? url.pathname + url.search + url.hash : null
}
const next = sameSite(params.get('next'))
params.delete('new')
params.delete('next')
// Google sends people back here with ?error=… when its login didn't work.
const googleError = params.get('error')
params.delete('error')
const oauthQuery = params.toString() || undefined

async function post<T = unknown>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error?.message ?? data.error ?? data.message ?? 'Something went wrong. Try again.')
  return data
}
async function login(key: string) {
  const result = await post<{ url?: string }>('/account/login', { key: key.trim(), oauthQuery })
  try {
    localStorage.setItem('callgeist-has-account', '1')
  } catch {
    /* storage blocked (private mode): only a hint */
  }
  location.href = result.url ?? next ?? '/connections'
}

// Keep the OAuth query when switching between log in and create.
$<HTMLAnchorElement>('#toCreate').href =
  '/login?new' + (oauthQuery ? '&' + oauthQuery : '') + (next ? '&next=' + encodeURIComponent(next) : '')
const loginHref =
  '/login?login' + (oauthQuery ? '&' + oauthQuery : '') + (next ? '&next=' + encodeURIComponent(next) : '')
$<HTMLAnchorElement>('#toLogin').href = loginHref
$<HTMLAnchorElement>('#keyToLogin').href = loginHref
if (params.has('client_id')) $('#loginIntro').textContent = 'Log in to give your AI access to Callgeist.'
if (next?.startsWith('/connections/sign-in'))
  $('#loginIntro').textContent = 'Log in to finish connecting the server your AI added.'
if (params.has('client_id'))
  $('#createIntro').textContent =
    'Your AI wants to use Callgeist. Create a free account: no email, no password. How do you want to log in?'
// An AI sent a visitor this browser doesn't know (AI login windows often have
// fresh storage): ask whether they have an account instead of guessing.
let known = false
try {
  known = localStorage.getItem('callgeist-has-account') === '1'
} catch {
  /* storage blocked (private mode): only a hint */
}
const firstVisitFromAi = params.has('client_id') && !known && !wantsLogin && !creating
const views = ['#startView', '#loginView', '#createView']
const showView = (view: string) => {
  for (const v of views) $(v).hidden = v !== view
}
if (firstVisitFromAi) showView('#startView')
else if (creating) showView('#createView')
$('#startLogin').onclick = () => {
  showView('#loginView')
  if (!passkeysWork()) $('#key').focus()
}
$('#startCreate').onclick = () => showView('#createView')

// Passkeys: log in with a fingerprint or face instead of pasting the key.
if (passkeysWork()) {
  $('#passkeyLogin').hidden = false
  $('#passkeyButton').onclick = async () => {
    $('#loginError').textContent = ''
    try {
      const result = await logInWithPasskey(oauthQuery)
      if (!result) return // cancelled
      try {
        localStorage.setItem('callgeist-has-account', '1')
      } catch {
        /* storage blocked (private mode): only a hint */
      }
      location.href = result.url ?? next ?? '/connections'
    } catch (e) {
      $('#loginError').textContent =
        (e instanceof Error ? e.message : '') || 'No passkey found for Callgeist on this device. Use your account key.'
    }
  }
} else $('#key').autofocus = true

// Google: a Google login opens the account linked to it, or makes a new one.
async function continueWithGoogle(error: HTMLElement) {
  error.textContent = ''
  try {
    const back = location.pathname + location.search.replace(/([?&])error=[^&]*&?/, '$1')
    const result = await post<{ url: string }>('/api/auth/sign-in/social', {
      provider: 'google',
      callbackURL: next ?? '/connections',
      errorCallbackURL: back,
      oauth_query: oauthQuery,
    })
    try {
      localStorage.setItem('callgeist-has-account', '1')
    } catch {
      /* storage blocked (private mode): only a hint */
    }
    location.href = result.url
  } catch (e) {
    error.textContent = e instanceof Error ? e.message : String(e)
  }
}
fetch('/login/options')
  .then((r) => r.json() as Promise<{ google?: boolean }>)
  .then(({ google }) => {
    if (!google) return
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-google]')) {
      button.hidden = false
      const error = button.closest('#createView') ? $('#createError') : $('#loginError')
      button.onclick = () => continueWithGoogle(error)
    }
    $('#loginIntro').textContent = $('#loginIntro').textContent.replace(
      'Log in with a passkey',
      'Log in with Google, a passkey',
    )
  })
  .catch(() => {
    /* no Google button then */
  })
if (googleError)
  $('#loginError').textContent =
    googleError === 'account_already_linked_to_different_user'
      ? 'That Google account belongs to another Callgeist account.'
      : 'Google login did not work. Try again, or use a passkey or your account key.'

$('#loginView').onsubmit = async (event) => {
  event.preventDefault()
  $('#loginError').textContent = ''
  try {
    await login($<HTMLInputElement>('#key').value)
  } catch (e) {
    $('#loginError').textContent = e instanceof Error ? e.message : String(e)
  }
}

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
