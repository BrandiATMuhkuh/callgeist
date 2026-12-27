// Callgeist's own MCP App pages: the app viewer and the Servers app, bundled from web/apps.
import type { Tool } from '@modelcontextprotocol/server'
import { baseURL } from '../auth/auth.ts'
import { openClients } from '../servers/clients.ts'
import { uiOf, type Session } from './connections.ts'
import type { LocalEntry } from './resources.ts'
import { appPage } from './app-pages.ts'

export const viewerUri = 'ui://callgeist/apps.html'
const viewerMime = 'text/html;profile=mcp-app'
// The Servers app (list, add, sign in, remove) shown with list_servers and add_server.
export const serversUri = 'ui://callgeist/servers.html'

const viewer = () => appPage('app')
const servers = () => appPage('servers')

// A domain a server may add to the viewer's CSP: https://host[:port], with an optional *. subdomain
// wildcard. Nothing else, so a server can't widen the policy with * or inject directives.
const cspSource = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i

// The viewer also hosts servers' app pages in a nested frame, which inherits the viewer's
// content security policy, so it allows what those pages declare (_meta.ui.csp) together.
export const viewerEntry = ({ userId, connections }: Session): LocalEntry => ({
  resource: { uri: viewerUri, name: 'Callgeist app viewer', mimeType: viewerMime },
  async read() {
    const pages = connections.flatMap((c) =>
      c.tools.flatMap((t: Tool) => (uiOf(t)?.resourceUri ? [[c.prefix, uiOf(t)!.resourceUri!] as const] : [])),
    )
    const csp: Record<string, Set<string>> = {}
    if (pages.length) {
      const live = await openClients(userId, [...new Set(pages.map(([prefix]) => prefix))])
      try {
        for (const [prefix, uri] of new Map(
          pages.map(([prefix, uri]) => [prefix + '\n' + uri, [prefix, uri]]),
        ).values()) {
          const read = await live.clients
            .get(prefix)
            ?.readResource({ uri })
            .catch(() => undefined)
          for (const content of read?.contents ?? []) {
            const declared = (content._meta?.ui as { csp?: Record<string, string[]> } | undefined)?.csp ?? {}
            for (const [kind, domains] of Object.entries(declared))
              if (Array.isArray(domains))
                for (const d of domains) if (cspSource.test(String(d))) (csp[kind] ??= new Set()).add(d)
          }
        }
      } finally {
        await live.close()
      }
    }
    return {
      contents: [
        {
          uri: viewerUri,
          mimeType: viewerMime,
          text: await viewer(),
          _meta: {
            ui: { csp: Object.fromEntries(Object.entries(csp).map(([k, v]) => [k, [...v]])), prefersBorder: true },
          },
        },
      ],
    }
  },
})

export const serversEntry: LocalEntry = {
  resource: { uri: serversUri, name: 'Callgeist servers', mimeType: viewerMime },
  // Server icons come from Callgeist itself (/server-icon/<host>), nothing else loads.
  async read() {
    return {
      contents: [
        {
          uri: serversUri,
          mimeType: viewerMime,
          text: await servers(),
          _meta: { ui: { csp: { resourceDomains: [baseURL] }, prefersBorder: true } },
        },
      ],
    }
  },
}
