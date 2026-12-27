// Callgeist's own MCP App pages (the app viewer, the Servers app): one HTML file each, with its
// script bundled inline (iife, so its names can't clash with an app's own scripts).
// `bun run build` writes them to dist/app-pages/ for the compiled server, which can't bundle at
// runtime; without that folder (bun run dev) they're bundled here, once per process.
const pages = {
  app: { html: '../../web/apps/app.html', script: '../../web/apps/app-view.ts' },
  servers: { html: '../../web/apps/servers.html', script: '../../web/apps/servers-view.ts' },
}
export type AppPage = keyof typeof pages
export const appPageNames = Object.keys(pages) as AppPage[]

export async function buildAppPage(name: AppPage) {
  const { html, script } = pages[name]
  const built = await Bun.build({
    entrypoints: [new URL(script, import.meta.url).pathname],
    target: 'browser',
    format: 'iife',
    minify: true,
  })
  if (!built.success) throw Error('Could not bundle ' + script + ': ' + built.logs.join('\n'))
  return (
    (await Bun.file(new URL(html, import.meta.url)).text()) + '<script>' + (await built.outputs[0].text()) + '</script>'
  )
}

export const prebuiltAppPage = (name: AppPage) =>
  Bun.file(new URL(`../../dist/app-pages/${name}.html`, import.meta.url))

const cache = new Map<AppPage, Promise<string>>()
export function appPage(name: AppPage) {
  let page = cache.get(name)
  if (!page) {
    const prebuilt = prebuiltAppPage(name)
    page = prebuilt.exists().then((found) => (found ? prebuilt.text() : buildAppPage(name)))
    cache.set(name, page)
  }
  return page
}
