// Better Auth's endpoints, and what the login and consent pages ask before they show.
import { auth, providers } from '../auth/auth.ts'
import { currentUser } from '../http/guards.ts'
import { logged } from '../http/log.ts'
import { json, routes, secure } from '../http/respond.ts'

// Where an AI client really comes from, for the consent page: anyone can register a client
// named "Claude", but not one at claude.ai. A CIMD client_id is the client's own HTTPS URL;
// otherwise the redirect_uri, which Better Auth checked against the client and signed into the query.
function clientSite(query: URLSearchParams) {
  for (const value of [query.get('client_id'), query.get('redirect_uri')])
    try {
      const url = new URL(value ?? '')
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.host
      if (url.protocol) return url.protocol.slice(0, -1) + ' app' // e.g. cursor:// → "cursor app"
    } catch {
      /* not a URL: try the next */
    }
  return null
}

export const oauthRoutes = routes({
  // Better Auth: /api/auth/* plus the OAuth discovery documents MCP clients look for.
  '/api/auth/*': (req) => logged(req, () => auth.handler(req)),
  '/.well-known/*': (req) => logged(req, () => auth.handler(req)),
  // Which outside logins are set up, so the login page shows only those buttons.
  '/login/options': () => json(providers),
  '/consent/info': {
    GET: secure(async (req) => {
      if (!(await currentUser(req))) return json({ error: 'Sign in first.' }, 401)
      const clientId = new URL(req.url).searchParams.get('client_id')
      const client = clientId
        ? await auth.api
            .getOAuthClientPublic({ query: { client_id: clientId }, headers: req.headers })
            .catch(() => null)
        : null
      return json({ name: client?.client_name ?? 'An AI app', site: clientSite(new URL(req.url).searchParams) })
    }),
  },
})
