// Every response: https only, and no framing by other sites.
// - A request that reached us over plain http (Railway's edge says so in X-Forwarded-Proto) is
//   sent to https. Railway's edge already does this; this keeps it true behind any proxy.
//   A request to the bare domain (callgeist.com) is sent to the www address too.
// - HSTS makes browsers use https by themselves from then on, even when someone types http://.
// - frame-ancestors / X-Frame-Options: no other site can put our pages in a frame (clickjacking).
// - Pages that run only Callgeist's own bundled code (login, consent…) also get a strict policy.
// Bun's HTML page routes take no headers, so those pages are served from an internal path
// and passed through here.
import type { HTMLBundle } from 'bun'

type Handler = (req: Request, server: Bun.Server<undefined>) => Response | Promise<Response>
type Routes = Record<string, unknown>

export interface HttpsOptions {
  baseURL: string
  port: number
  // Pages that get the strict policy. Not the main site pages: their MCP App frames (srcdoc)
  // inherit the page's policy, and those apps run their own inline scripts.
  strictPages: string[]
  // Bun's dev server (hot reload) injects its own scripts, so the strict policy is off then.
  development: boolean
}

// No script, style or connection from anywhere but Callgeist itself.
const strictPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
].join('; ')

export function httpsOnly<R extends string>(
  routes: Bun.Serve.Routes<undefined, R>,
  options: HttpsOptions,
): Bun.Serve.Routes<undefined, R> {
  const { baseURL, port } = options
  const secure = baseURL.startsWith('https://')
  // The bare domain (callgeist.com for www.callgeist.com) only redirects: logins, cookies and the
  // AI clients' OAuth all belong to the one address in CALLGEIST_URL.
  const home = new URL(baseURL).host
  const bare = home.startsWith('www.') ? home.slice(4) : undefined

  const guard =
    (handler: Handler): Handler =>
    async (req, server) => {
      const url = new URL(req.url)
      if ((secure && req.headers.get('x-forwarded-proto') === 'http') || url.host === bare) {
        return Response.redirect(new URL(url.pathname + url.search, baseURL).href, 301)
      }
      const response = await handler(req, server)
      const headers = new Headers(response.headers)
      if (secure) headers.set('strict-transport-security', 'max-age=63072000; includeSubDomains')
      if (!headers.has('content-security-policy')) headers.set('content-security-policy', "frame-ancestors 'none'")
      headers.set('x-frame-options', 'DENY')
      headers.set('x-content-type-options', 'nosniff')
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    }

  // An HTML page: Bun serves it at /_html/<path>; the public path fetches it from there.
  const page =
    (internal: string, strict: boolean): Handler =>
    async (req) => {
      const headers = new Headers(req.headers)
      headers.delete('accept-encoding')
      const response = await fetch(`http://127.0.0.1:${port}${internal}`, { headers })
      const out = new Headers(response.headers)
      out.delete('content-encoding')
      out.delete('content-length')
      if (strict && !options.development) out.set('content-security-policy', strictPolicy)
      return new Response(response.body, { status: response.status, headers: out })
    }

  const isPage = (value: unknown): value is HTMLBundle =>
    typeof value === 'object' && value !== null && 'index' in value
  const out: Routes = {}
  for (const [path, value] of Object.entries(routes)) {
    if (isPage(value)) {
      const internal = '/_html' + (path === '/' ? '/index' : path)
      out[internal] = value
      out[path] = guard(page(internal, options.strictPages.includes(path)))
    } else if (typeof value === 'function') out[path] = guard(value as Handler)
    else if (value instanceof Response) out[path] = guard(() => value.clone())
    else if (typeof value === 'object' && value !== null)
      out[path] = Object.fromEntries(
        Object.entries(value).map(([method, h]) => [method, typeof h === 'function' ? guard(h as Handler) : h]),
      )
    else out[path] = value
  }
  return out as Bun.Serve.Routes<undefined, R>
}
