// What the login link says: create or log in, where to go after, and the AI's OAuth query to pass on.
const params = new URLSearchParams(location.search)
export const fromAi = params.has('client_id')
export const creating = params.has('new')
export const wantsLogin = params.has('login')
params.delete('login')
// Only a page on this site: paths like /\evil.com lead to other sites, so compare origins.
const sameSite = (value: string | null) => {
  if (!value?.startsWith('/')) return null
  const url = new URL(value, location.origin)
  return url.origin === location.origin ? url.pathname + url.search + url.hash : null
}
export const next = sameSite(params.get('next'))
params.delete('new')
params.delete('next')
// Google sends people back here with ?error=… when its login didn't work.
export const googleError = params.get('error')
params.delete('error')
export const oauthQuery = params.toString() || undefined
