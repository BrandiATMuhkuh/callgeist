// /server-icon/<host>: a connected server's icon, served from Callgeist.
import { iconSignature } from '../icon-link.ts'
import { sql } from '../db.ts'
import { serverIcon } from '../icons/server-icon.ts'
import { currentUser } from '../http/guards.ts'
import { routes } from '../http/respond.ts'
import { publicServers } from '../../shared/public-servers.ts'

export const serverIconRoutes = routes({
  '/server-icon/:host': async (req) => {
    const host = req.params.host.toLowerCase()
    // Public servers' icons for everyone; other hosts only for a signed-in user who connected
    // them (not an open image proxy, and nobody learns which hosts others use).
    const open =
      publicServers.some((p) => new URL(p.url).hostname === host) ||
      new URL(req.url).searchParams.get('s') === iconSignature(host)
    const user = open ? undefined : await currentUser(req)
    const known =
      /^[a-z0-9.-]+$/.test(host) &&
      (open ||
        (!!user &&
          (
            await sql`SELECT 1 FROM cg_connection WHERE user_id = ${user.id}
            AND (url LIKE ${'https://' + host + '/%'} OR url = ${'https://' + host}) LIMIT 1`
          ).length > 0))
    const icon = known ? await serverIcon(host) : null
    const cache = 'private, max-age=86400'
    if (!icon?.body)
      return new Response('No icon', { status: 404, headers: { 'cache-control': 'private, max-age=300' } })
    return new Response(icon.body as Uint8Array<ArrayBuffer>, {
      headers: {
        'content-type': icon.type,
        'cache-control': cache,
        // Opened directly, an SVG would be a page on our origin: no scripts, no requests.
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'x-content-type-options': 'nosniff',
      },
    })
  },
})
