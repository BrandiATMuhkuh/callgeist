// The request log for sign-ins, discovery and MCP.

// One log line per sign-in, discovery and MCP request: method, path (never the query,
// which can hold codes), status, the MCP method and protocol version, and the calling
// client. Enough to see how an AI client gets on when it connects; no tokens.
export async function logged(req: Request, handle: () => Promise<Response> | Response) {
  const url = new URL(req.url)
  let rpc = ''
  if (url.pathname === '/mcp' && req.method === 'POST') {
    const body = await req
      .clone()
      .json()
      .catch(() => null)
    const first = Array.isArray(body) ? body[0] : body
    if (first?.method)
      rpc = ' ' + first.method + (first.params?.protocolVersion ? '@' + first.params.protocolVersion : '')
  }
  const response = await handle()
  const agent = (req.headers.get('user-agent') ?? '-').slice(0, 80)
  const version = req.headers.get('mcp-protocol-version')
  console.log(
    `[req] ${req.method} ${url.pathname}${rpc} -> ${response.status}${version ? ' mcp=' + version : ''}${req.headers.get('authorization') ? ' auth' : ''} ua="${agent}"`,
  )
  return response
}
