// Passkeys (Touch ID, Face ID, Windows Hello, security keys) against Better Auth's
// passkey plugin. Done by hand rather than with the auth client, so logging in can
// carry the AI's OAuth request (oauth_query) and continue to the consent page.
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser'

export const passkeysWork = () => browserSupportsWebAuthn()

async function call(path, options = {}) {
  const response = await fetch('/api/auth' + path, { ...options, headers: { 'content-type': 'application/json', ...options.headers } })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data?.message ?? 'That did not work. Try again.')
  return data
}
const cancelled = error => error?.name === 'NotAllowedError' || error?.name === 'AbortError'

// Log in with a passkey. Returns Better Auth's answer: { url } when an AI's sign-in continues.
export async function logInWithPasskey(oauthQuery) {
  const options = await call('/passkey/generate-authenticate-options')
  let response
  try { response = await startAuthentication({ optionsJSON: options }) }
  catch (error) { if (cancelled(error)) return null; throw error }
  const { clientExtensionResults, ...body } = response
  return call('/passkey/verify-authentication', { method: 'POST', body: JSON.stringify({ response: body, ...(oauthQuery && { oauth_query: oauthQuery }) }) })
}

// Save a passkey for the signed-in account. `name` is what the password manager shows.
export async function addPasskey(name) {
  const options = await call('/passkey/generate-register-options?' + new URLSearchParams({ name }))
  let response
  try { response = await startRegistration({ optionsJSON: options }) }
  catch (error) {
    if (cancelled(error)) return null
    if (error?.name === 'InvalidStateError') throw Error('This device already has a passkey for this account.')
    throw error
  }
  const { clientExtensionResults, ...body } = response
  return call('/passkey/verify-registration', { method: 'POST', body: JSON.stringify({ response: body, name }) })
}

export const deletePasskey = id => call('/passkey/delete-passkey', { method: 'POST', body: JSON.stringify({ id }) })
