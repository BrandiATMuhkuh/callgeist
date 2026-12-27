// Google: a Google login opens the account linked to it, or makes a new one.
import { $ } from '../shared/dom.ts'
import { googleError, next, oauthQuery } from './query.ts'
import { post, rememberAccount } from './session.ts'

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
    rememberAccount()
    location.href = result.url
  } catch (e) {
    error.textContent = e instanceof Error ? e.message : String(e)
  }
}

// The Google buttons show only when the server has Google set up.
export function wireGoogle() {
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
}
