// The OAuth side of a downstream connection: what is stored per server, and the SDK's client provider.
import type {
  OAuthClientProvider,
  OAuthClientMetadata,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from '@modelcontextprotocol/client'
import { randomText } from '../db.ts'
import { baseURL } from '../auth/auth.ts'
import { checkRemote } from './urls.ts'

const callback = baseURL + '/connections/callback'

// OAuth state for one server, stored sealed in the oauth column.
export interface LoginData {
  nonce?: string
  client?: StoredOAuthClientInformation
  tokens?: StoredOAuthTokens
  verifier?: string
  discovery?: OAuthDiscoveryState
  headers?: Record<string, string> // extra request headers (API keys), set in the Edit dialog
}

// OAuthClientProvider backed by a plain object that the caller persists.
export class Login implements OAuthClientProvider {
  data: LoginData
  onChange?: () => Promise<void>
  clientMetadata: OAuthClientMetadata
  redirect?: string
  constructor(state: LoginData, onChange?: () => Promise<void>) {
    this.data = state
    this.onChange = onChange
    this.clientMetadata = {
      client_name: 'Callgeist',
      redirect_uris: [callback],
      response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
    }
  }
  get redirectUrl() {
    return callback
  }
  state() {
    return (this.data.nonce ??= randomText(24))
  }
  clientInformation() {
    return this.data.client
  }
  saveClientInformation(client: StoredOAuthClientInformation) {
    this.data.client = client
    return this.onChange?.()
  }
  tokens() {
    return this.data.tokens
  }
  saveTokens(tokens: StoredOAuthTokens) {
    this.data.tokens = tokens
    return this.onChange?.()
  }
  saveCodeVerifier(verifier: string) {
    this.data.verifier = verifier
  }
  codeVerifier() {
    return this.data.verifier!
  }
  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.data.discovery = state
  }
  discoveryState() {
    return this.data.discovery
  }
  redirectToAuthorization(url: URL) {
    this.redirect = checkRemote(url.href ?? url).href
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    if (scope === 'all' || scope === 'tokens') delete this.data.tokens
    if (scope === 'all' || scope === 'client') delete this.data.client
    if (scope === 'all' || scope === 'verifier') delete this.data.verifier
    if (scope === 'all' || scope === 'discovery') delete this.data.discovery
    return this.onChange?.()
  }
}
