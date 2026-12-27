// Resources and skills: reuse the local proxy's forwarding (resources.ts). Its handlers
// read from `sources`, which is filled with live downstream clients just for the
// duration of each request and closed again, so the server stays stateless.
import type { Server } from '@modelcontextprotocol/server'
import type { Client } from '@modelcontextprotocol/client'
import { skill } from '../public.ts'
import { openClients } from '../servers/clients.ts'
import { serversUri, viewerUri } from './views.ts'

const prefixOf = (uri: string | undefined) =>
  /^(?:skill:\/\/callgeist|callgeist:\/\/resources|callgeist:\/\/instructions)\/([^/]+)/.exec(uri ?? '')?.[1]
// A spec request ({ params: { uri } }) or a custom method's parsed params ({ uri }).
type Scoped = { params?: { uri?: string }; uri?: string } | undefined
type Handler = (
  request: Scoped,
  ...more: unknown[]
) => Promise<{ _meta?: { errors?: Record<string, string> } } | undefined>

// The server to register resource handlers on, with each handler opening the clients it needs.
export function withLiveSources(server: Server, userId: string, sources: Map<string, Client>) {
  // The overloads can't be forwarded generically, so the same arguments are passed on as they came.
  const forward: { setRequestHandler(method: string, ...args: unknown[]): void } = server
  const scoped: Pick<Server, 'setRequestHandler'> = {
    setRequestHandler(method: string, ...rest: unknown[]) {
      const handler = rest.pop() as Handler
      forward.setRequestHandler(method, ...rest, async (request: Scoped, ...more: unknown[]) => {
        const uri = request?.params?.uri ?? request?.uri
        if (uri === viewerUri || uri === serversUri || uri === skill.uri) return handler(request, ...more)
        const only = prefixOf(uri)
        const live = await openClients(userId, only ? [only] : undefined)
        for (const [prefix, client] of live.clients) sources.set(prefix, client)
        try {
          const result = await handler(request, ...more)
          if (result?._meta?.errors && Object.keys(live.errors).length) Object.assign(result._meta.errors, live.errors)
          return result
        } finally {
          for (const prefix of live.clients.keys()) sources.delete(prefix)
          await live.close()
        }
      })
    },
  }
  return scoped
}
