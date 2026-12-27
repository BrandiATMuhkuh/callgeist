// Which URLs Callgeist will talk to: the server URLs users add, and the URLs those servers hand back.
import { allowLoopback } from '../safe-fetch.ts'

export function checkUrl(value: string | URL) {
  const url = new URL(value)
  const local = allowLoopback && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !local) || url.username || url.password || url.hash || url.search) {
    throw Error('Use a public HTTPS MCP URL without credentials, query or fragment.')
  }
  return url
}
// For URLs the remote server hands us (OAuth endpoints, the sign-in page): HTTPS and no
// embedded credentials, but a query string is normal there (?client_id=…&state=…).
export function checkRemote(value: string | URL) {
  const url = new URL(value)
  const local = allowLoopback && ['localhost', '127.0.0.1'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !local) || url.username || url.password)
    throw Error('Refusing non-HTTPS or credentialed URL from the remote server.')
  return url
}
