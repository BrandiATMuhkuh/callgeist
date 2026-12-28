// Callgeist's own icons and brand logos, straight from ./assets.
import { routes } from '../http/respond.ts'

const assets = import.meta.dir + '/../../assets/'

// Icons for browsers, favicon services and MCP clients (the server info lists them).
export const staticRoutes = routes({
  '/favicon.ico': new Response(await Bun.file(assets + 'favicon.ico').bytes(), {
    headers: { 'content-type': 'image/x-icon', 'cache-control': 'public, max-age=86400' },
  }),
  '/apple-touch-icon.png': new Response(await Bun.file(assets + 'icons/icon-180.png').bytes(), {
    headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
  }),
  // The link-preview image (Open Graph) at a fixed URL, since previews need an absolute, unhashed address.
  '/og.jpg': new Response(await Bun.file(assets + 'social/og.jpg').bytes(), {
    headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' },
  }),
  // Brand logos (CC0, see brand/LICENSE.md) at fixed paths, for scripts that build the signed-in pages.
  '/brand/:file': (req) => {
    const file = req.params.file
    if (!/^[a-z-]+\.svg$/.test(file)) return new Response('Not found', { status: 404 })
    const svg = Bun.file(assets + 'brand/' + file)
    return svg.size
      ? new Response(svg, {
          headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' },
        })
      : new Response('Not found', { status: 404 })
  },
  '/icons/:file': (req) => {
    const file = req.params.file
    if (!/^icon-(32|180|512)\.png$/.test(file)) return new Response('Not found', { status: 404 })
    return new Response(Bun.file(assets + 'icons/' + file), {
      headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' },
    })
  },
})
