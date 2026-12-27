// Log in with an account key, or create an account. When an AI client (Claude, Codex…)
// sent the user here, its OAuth query is passed on so the sign-in continues to consent.
import { $ } from '../shared/dom.ts'
import { passkeysWork, logInWithPasskey } from '../shared/passkeys.ts'
import { wireCreate } from './create.ts'
import { wireGoogle } from './google.ts'
import { creating, fromAi, next, oauthQuery, wantsLogin } from './query.ts'
import { login, rememberAccount } from './session.ts'

// Keep the OAuth query when switching between log in and create.
$<HTMLAnchorElement>('#toCreate').href =
  '/login?new' + (oauthQuery ? '&' + oauthQuery : '') + (next ? '&next=' + encodeURIComponent(next) : '')
const loginHref =
  '/login?login' + (oauthQuery ? '&' + oauthQuery : '') + (next ? '&next=' + encodeURIComponent(next) : '')
$<HTMLAnchorElement>('#toLogin').href = loginHref
$<HTMLAnchorElement>('#keyToLogin').href = loginHref
if (fromAi) $('#loginIntro').textContent = 'Log in to give your AI access to Callgeist.'
if (next?.startsWith('/connections/sign-in'))
  $('#loginIntro').textContent = 'Log in to finish connecting the server your AI added.'
if (fromAi)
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
const firstVisitFromAi = fromAi && !known && !wantsLogin && !creating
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
      rememberAccount()
      location.href = result.url ?? next ?? '/connections'
    } catch (e) {
      $('#loginError').textContent =
        (e instanceof Error ? e.message : '') || 'No passkey found for Callgeist on this device. Use your account key.'
    }
  }
} else $('#key').autofocus = true

wireGoogle()

$('#loginView').onsubmit = async (event) => {
  event.preventDefault()
  $('#loginError').textContent = ''
  try {
    await login($<HTMLInputElement>('#key').value)
  } catch (e) {
    $('#loginError').textContent = e instanceof Error ? e.message : String(e)
  }
}

wireCreate()
