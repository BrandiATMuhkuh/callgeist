// What the page knows about the signed-in person: their account, and their servers' tools.
import type { Account, Discovery } from './types.ts'

export const state = {} as {
  account: Account // { account, createdAt, mcpUrl, clients }
  discovery?: Discovery // { providers, failures, tools, mcpUrl }
}

export async function refreshAccount() {
  const response = await fetch('/account/info')
  if (response.ok) state.account = await response.json()
}

// The tool list comes from the user's own MCP connection (it reaches every connected service).
export async function loadDiscovery(fresh = false) {
  if (state.discovery && !fresh) return state.discovery
  const response = await fetch('/app')
  if (!response.ok) throw Error(await response.text())
  const data: Discovery = await response.json()
  state.discovery = { ...data, providers: data.providers ?? {}, failures: data.failures ?? {} }
  return state.discovery
}
export const connected = (d: Pick<Discovery, 'providers'>) => Object.entries(d.providers).filter(([, p]) => p.url)

// Every way to log in: keys, passkeys and linked logins (Google). The last one can't go.
export const loginTotal = () =>
  (state.account.keys ?? []).length + (state.account.passkeys ?? []).length + (state.account.linked ?? []).length
