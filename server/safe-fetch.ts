// fetch() for everything Callgeist sends to other servers (MCP calls, OAuth
// discovery, token requests). Only public internet addresses may be reached:
// the hostname is resolved once, every address is checked, and the request goes
// to the checked address itself, so a second DNS answer can't change it (DNS
// rebinding). TLS still verifies the certificate for the real hostname.
// Redirects are returned, never followed.
// CALLGEIST_ALLOW_LOOPBACK=1 also allows 127.0.0.1/localhost, for local tests only.
import { classifyHost, isPublicRoutableHost } from '@better-auth/core/utils/host'

export const allowLoopback = process.env.CALLGEIST_ALLOW_LOOPBACK === '1'
const loopback = (address: string) => address === '127.0.0.1' || address === '::1'
const allowed = (address: string) => isPublicRoutableHost(address) || (allowLoopback && loopback(address))

// Every address the hostname resolves to, all checked; IPv4 first, since many
// networks have no IPv6 route.
async function checkedAddresses(hostname: string) {
  const literal = classifyHost(hostname)
  if (literal.literal !== 'fqdn') {
    if (!allowed(literal.canonical)) throw new TypeError('Blocked: ' + hostname + ' is not a public address')
    return [literal.canonical]
  }
  const addresses = (await Bun.dns.lookup(hostname)).map((a) => a.address)
  if (!addresses.length) throw new TypeError('No DNS addresses for ' + hostname)
  for (const address of addresses) {
    if (!allowed(address)) throw new TypeError('Blocked: ' + hostname + ' resolves to a non-public address')
  }
  return [...new Set(addresses)].sort((a, b) => Number(a.includes(':')) - Number(b.includes(':')))
}
// Errors where nothing reached the server, so the next address may be tried.
const unreachable = new Set<unknown>([
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ConnectionRefused',
  'ConnectionClosed',
])

export async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init)
  const url = new URL(req.url)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const local = allowLoopback && ['localhost', '127.0.0.1'].includes(hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new TypeError('Only HTTPS URLs are allowed: ' + url.origin)

  // Send the request to a checked address; Host and TLS name stay the real hostname.
  const addresses = await checkedAddresses(hostname)
  const headers = new Headers(req.headers)
  headers.set('host', url.host)
  const body = req.body ? await req.arrayBuffer() : undefined
  for (const [i, address] of addresses.entries()) {
    const target = new URL(url)
    target.hostname = address.includes(':') ? `[${address}]` : address
    try {
      return await fetch(target, {
        method: req.method,
        headers,
        body,
        signal: init?.signal ?? req.signal,
        redirect: 'manual',
        ...(url.protocol === 'https:' && { tls: { serverName: hostname } }),
      })
    } catch (e) {
      const code = typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined
      if (i === addresses.length - 1 || !unreachable.has(code)) throw e
    }
  }
  // Not reached: the last address returns or throws above.
  throw new TypeError('No DNS addresses for ' + hostname)
}
