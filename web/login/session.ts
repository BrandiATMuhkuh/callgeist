// Logging in with an account key, and remembering that this browser has an account.
import { next, oauthQuery } from './query.ts'

export async function post<T = unknown>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error?.message ?? data.error ?? data.message ?? 'Something went wrong. Try again.')
  return data
}

export function rememberAccount() {
  try {
    localStorage.setItem('callgeist-has-account', '1')
  } catch {
    /* storage blocked (private mode): only a hint */
  }
}

export async function login(key: string) {
  const result = await post<{ url?: string }>('/account/login', { key: key.trim(), oauthQuery })
  rememberAccount()
  location.href = result.url ?? next ?? '/connections'
}
