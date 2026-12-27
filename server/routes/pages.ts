// The HTML pages, and Markdown for agents that ask for it.
import { markdownFor, wantsMarkdown, markdownLink } from '../public.ts'
import { port } from '../config.ts'
import { routes } from '../http/respond.ts'
import home from '../../web/site/host.html'
import developer from '../../web/developer/developer.html'
import login from '../../web/login/login.html'
import consent from '../../web/consent/consent.html'
import docsPage from '../../web/docs/docs.html'

// The landing page and the docs answer agents that ask for Markdown (Accept:
// text/markdown) with the Markdown version; browsers get the HTML page (served by
// Bun from an internal path) with a Link header pointing at the Markdown.
const negotiated = (path: '/' | '/docs', internal: string, markdownPath: string) => async (req: Request) => {
  if (wantsMarkdown(req)) return markdownFor[path]()
  const headers = new Headers(req.headers)
  headers.delete('accept-encoding')
  const page = await fetch(`http://127.0.0.1:${port}${internal}`, { headers })
  const out = new Headers(page.headers)
  out.delete('content-encoding')
  out.delete('content-length')
  out.set('vary', 'Accept')
  out.set('link', markdownLink(markdownPath))
  return new Response(page.body, { status: page.status, headers: out })
}

// Pages (Bun bundles each HTML file with its scripts and styles). They hold no
// user data; they load everything from the signed-in JSON routes.
export const pageRoutes = routes({
  '/': negotiated('/', '/_page/home', '/index.md'),
  '/_page/home': home,
  '/docs': negotiated('/docs', '/_page/docs', '/docs.md'),
  '/_page/docs': docsPage,
  '/connections': home,
  '/apps': home,
  '/settings': home,
  '/apps/:id': home,
  '/developer': developer,
  '/login': login,
  '/consent': consent,
  '/comparison': new Response('Not found', { status: 404 }),
})

// Pages that run only Callgeist's own bundled code, so they get the strict policy (https-only.ts).
export const strictPages = ['/login', '/consent', '/developer', '/_page/docs']
