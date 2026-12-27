// Extra headers for servers that take an API key instead of a sign-in. Names a browser
// would refuse to send, or that the transport sets itself, are not allowed.
const reservedHeaders =
  /^(host|content-length|content-type|accept|connection|cookie|mcp-protocol-version|mcp-session-id|transfer-encoding)$/i
export function checkHeaders(headers: Record<string, string>) {
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(name)) throw Error('Header name not allowed: ' + name)
    if (reservedHeaders.test(name)) throw Error(name + ' is set by Callgeist and cannot be changed.')
    if (/[\r\n]/.test(value) || value.length > 4096) throw Error('Header value not allowed for ' + name)
  }
  return headers
}
