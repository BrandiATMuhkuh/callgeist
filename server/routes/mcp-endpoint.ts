// /mcp: the MCP endpoint AI clients connect to, behind OAuth.
import { requireMcpAuth } from '@better-auth/mcp'
import { auth, baseURL, resource } from '../auth/auth.ts'
import { sql } from '../db.ts'
import { mcpHandler } from '../mcp/mcp.ts'
import { currentUser } from '../http/guards.ts'
import { logged } from '../http/log.ts'
import { redirect, routes } from '../http/respond.ts'

// /mcp: Better Auth verifies the access token, then a fresh server is built for that user.
// Access tokens are signed JWTs checked without the database, so they would outlive a removed
// client or a deleted account until they expire. The user's consent for that client is checked
// too: removing the client (Settings) or the account ends its access at once.
const protectedMcp = requireMcpAuth(
  auth,
  async (request, claims) => {
    const clientId = String(claims.azp ?? claims.client_id ?? '')
    const [allowed] =
      await sql`SELECT 1 FROM oauthConsent WHERE userId = ${String(claims.sub)} AND clientId = ${clientId} LIMIT 1`
    if (!allowed)
      return new Response('Access was removed. Connect again.', {
        status: 401,
        headers: {
          'www-authenticate': `Bearer error="invalid_token", resource_metadata="${baseURL}/.well-known/oauth-protected-resource/mcp"`,
          'access-control-expose-headers': 'WWW-Authenticate',
        },
      })
    return mcpHandler.fetch(request, {
      authInfo: {
        token: '',
        clientId: String(claims.azp ?? claims.client_id ?? ''),
        scopes: String(claims.scope ?? '')
          .split(' ')
          .filter(Boolean),
        extra: { userId: claims.sub },
      },
    })
  },
  { resource },
)

export const mcpRoutes = routes({
  // MCP clients POST here with a token. A person who opens the link in a browser gets a
  // page instead of a JSON error: how to add it to their AI.
  '/mcp': async (req) => {
    if (req.method === 'GET' && !req.headers.get('authorization') && req.headers.get('accept')?.includes('text/html')) {
      return redirect((await currentUser(req)) ? '/settings' : '/?from=mcp')
    }
    return logged(req, () => protectedMcp(req))
  },
})
