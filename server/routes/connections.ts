// The Connections page's routes: add, edit and remove servers, and their OAuth sign-ins.
import {
  connect,
  editServer,
  finishConnect,
  disconnect,
  refreshTools,
  serverSettings,
  signInRedirect,
} from '../servers/downstream.ts'
import { currentUser, signedInPost } from '../http/guards.ts'
import { json, redirect, routes, secure } from '../http/respond.ts'

export const connectionRoutes = routes({
  '/connections/update': {
    POST: signedInPost(async (req, userId) => {
      const { action, prefix, url, clientId, headers, name, signIn } = await req.json()
      if (action === 'connect')
        return json(
          await connect(
            userId,
            String(prefix ?? '')
              .trim()
              .toLowerCase(),
            url,
            clientId || undefined,
            headers ?? undefined,
          ),
        )
      if (action === 'edit')
        return json(
          await editServer(userId, String(prefix), {
            name,
            url: url || undefined,
            headers,
            signIn,
            keepHeaders: true,
          }),
        )
      if (action === 'disconnect') {
        await disconnect(userId, prefix)
        return json({})
      }
      if (action === 'refresh') {
        await refreshTools(userId, prefix)
        return json({})
      }
      return new Response('Unknown action', { status: 400 })
    }),
  },
  // One server's settings for the Edit dialog (header names only, never their values).
  '/connections/settings': {
    GET: secure(async (req) => {
      const user = await currentUser(req)
      if (!user) return json({ error: 'Sign in first.' }, 401)
      try {
        return json(await serverSettings(user.id, new URL(req.url).searchParams.get('prefix') ?? ''))
      } catch (e) {
        return json({ error: e instanceof Error ? e.message : String(e) }, 404)
      }
    }),
  },
  // A sign-in the AI started with add_server: continue only for the same signed-in user.
  '/connections/sign-in': {
    GET: secure(async (req) => {
      const url = new URL(req.url)
      const user = await currentUser(req)
      if (!user) return redirect('/login?' + new URLSearchParams({ next: url.pathname + url.search }))
      const target = await signInRedirect(user.id, url.searchParams.get('state'))
      return redirect(target ?? '/connections?status=expired')
    }),
  },
  '/connections/callback': {
    GET: secure(async (req) => {
      const user = await currentUser(req)
      if (!user) return redirect('/login')
      const query = new URL(req.url).searchParams
      if (query.get('error')) return redirect('/connections?status=cancelled')
      try {
        const prefix = await finishConnect(user.id, query.get('state'), query.get('code'), query.get('iss'))
        return redirect('/connections?' + new URLSearchParams({ status: 'connected', prefix }))
      } catch {
        return redirect('/connections?status=failed')
      }
    }),
  },
})
