// What /account/info, /app and list_apps answer.
import type { publicServers } from '../../shared/public-servers.ts'

export type Time = string | number
export interface Client {
  id: string
  name: string
  allowedAt: Time
  lastUsed: Time | null
}
export interface Passkey {
  id: string
  name: string | null
  deviceType: string
  backedUp: boolean | number
  createdAt: Time
}
export interface Account {
  account: string
  createdAt: Time
  mcpUrl: string
  clients: Client[]
  installLinks: Record<string, string>
  passkeys?: Passkey[]
  keys?: AccountKey[]
  providers?: { google?: boolean }
  linked?: { provider: string; createdAt: Time }[]
}
export interface AccountKey {
  id: string
  label: string
  createdAt: Time
  lastUsed: Time | null
}
export interface Provider {
  url: string
  version?: string
}
export interface DiscoveredTool {
  name: string
  _meta?: { ui?: { resourceUri?: string } }
}
export interface Discovery {
  providers: Record<string, Provider>
  failures: Record<string, string>
  tools: DiscoveredTool[]
  mcpUrl: string
  version?: string
}
export interface AppSummary {
  id: string
  title: string
  tools: string[]
}
export type PublicServer = (typeof publicServers)[number]
