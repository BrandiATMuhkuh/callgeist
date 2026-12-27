// The state add_server hands the client while it waits for a sign-in (MCP multi
// round-trip requests). It comes back from the client, so it is signed and tied to
// the user and expires with the sign-in.
const stateKey = new TextEncoder().encode('callgeist-request-state:' + process.env.BETTER_AUTH_SECRET)
export interface SignInState {
  user: string
  name: string
  url: string
  signInUrl: string
  until: number
}
export const signState = (value: SignInState) => {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url')
  return body + '.' + new Bun.CryptoHasher('sha256', stateKey).update(body).digest('base64url')
}
export const readState = (token: unknown, userId: string): SignInState | null => {
  const [body, mac] = String(token ?? '').split('.')
  if (!body || mac !== new Bun.CryptoHasher('sha256', stateKey).update(body).digest('base64url')) return null
  const value: SignInState = JSON.parse(Buffer.from(body, 'base64url').toString())
  return value.user === userId && value.until > Date.now() ? value : null
}
