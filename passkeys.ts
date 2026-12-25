// Passkeys (Touch ID, Face ID, Windows Hello, security keys) against Better Auth's
// passkey plugin. Done by hand rather than with the auth client, so logging in can
// carry the AI's OAuth request (oauth_query) and continue to the consent page.
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser'

export const passkeysWork = () => browserSupportsWebAuthn()

interface CallOptions {
  method?: string
  body?: string
  headers?: Record<string, string>
}
async function call(path: string, options: CallOptions = {}) {
  const response = await fetch('/api/auth' + path, {
    ...options,
    headers: { 'content-type': 'application/json', ...options.headers },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data?.message ?? 'That did not work. Try again.')
  return data
}
const nameOf = (error: unknown) =>
  typeof error === 'object' && error !== null && 'name' in error ? error.name : undefined
const cancelled = (error: unknown) => nameOf(error) === 'NotAllowedError' || nameOf(error) === 'AbortError'

// Log in with a passkey. Returns Better Auth's answer: { url } when an AI's sign-in continues.
export async function logInWithPasskey(oauthQuery?: string) {
  const options = await call('/passkey/generate-authenticate-options')
  let response
  try {
    response = await startAuthentication({ optionsJSON: options })
  } catch (error) {
    if (cancelled(error)) return null
    throw error
  }
  const { clientExtensionResults, ...body } = response
  return call('/passkey/verify-authentication', {
    method: 'POST',
    body: JSON.stringify({ response: body, ...(oauthQuery && { oauth_query: oauthQuery }) }),
  })
}

// Save a passkey for the signed-in account. `name` is what the password manager shows.
export async function addPasskey(name: string) {
  const options = await call('/passkey/generate-register-options?' + new URLSearchParams({ name }))
  let response
  try {
    response = await startRegistration({ optionsJSON: options })
  } catch (error) {
    if (cancelled(error)) return null
    if (nameOf(error) === 'InvalidStateError')
      throw Error('This device already has a passkey for this account.', { cause: error })
    throw error
  }
  const { clientExtensionResults, ...body } = response
  return call('/passkey/verify-registration', { method: 'POST', body: JSON.stringify({ response: body, name }) })
}

export const deletePasskey = (id: string) =>
  call('/passkey/delete-passkey', { method: 'POST', body: JSON.stringify({ id }) })
