// Who may call a route: the signed-in user, and only from Callgeist's own pages.
import { auth } from '../auth/auth.ts'
import { origin } from '../config.ts'
import { json, secure, type Handler } from './respond.ts'

export const currentUser = async (req: Request) => (await auth.api.getSession({ headers: req.headers }))?.user

// JSON endpoints the explorer page posts to: same origin and signed in only.
// A request from Callgeist's own pages: its origin, sent as JSON (a plain cross-site form can't).
export const sameSiteJson = (req: Request) =>
  req.headers.get('origin') === origin && (req.headers.get('content-type') ?? '').startsWith('application/json')

export const signedInPost = (handler: (req: Request, userId: string) => Promise<Response>): Handler =>
  secure(async (req) => {
    if (req.headers.get('origin') !== origin) return new Response('Forbidden', { status: 403 })
    const user = await currentUser(req)
    if (!user) return new Response('Sign in first.', { status: 401 })
    try {
      return await handler(req, user.id)
    } catch (e) {
      return new Response((e as Error).message, { status: 500 })
    }
  })

export const accountRoute = (
  handler: (
    body: { id?: unknown; account?: unknown; key?: unknown },
    user: { id: string; email: string },
    req: Request,
  ) => Promise<Response>,
): Handler =>
  secure(async (req) => {
    if (req.headers.get('origin') !== origin) return new Response('Forbidden', { status: 403 })
    const user = await currentUser(req)
    if (!user) return json({ error: 'Sign in first.' }, 401)
    return handler(await req.json().catch(() => ({})), user, req)
  })
