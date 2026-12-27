// Icons of connected servers, fetched by Callgeist (public addresses only, no redirects
// to private ones) and cached, so pages and MCP Apps load them from Callgeist alone.
// Only hosts that some account connected are served, so this is not an open proxy.
import { safeFetch } from '../safe-fetch.ts'
import { publicServers } from '../../shared/public-servers.ts'

const iconCache = new Map<string, { at: number; body: Uint8Array<ArrayBuffer> | null; type: string }>()

// Fetch with redirects followed by hand, so every hop goes through safeFetch (public addresses only).
async function follow(start: string) {
  let url = start
  for (let hop = 0; hop < 4; hop++) {
    const response = await safeFetch(url, { signal: AbortSignal.timeout(4000) }).catch(() => null)
    if (!response) return null
    const next = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && next) {
      url = new URL(next, url).href
      continue
    }
    return { response, url }
  }
  return null
}

// A body read up to `limit` bytes; null when it is longer (a server can't make us buffer gigabytes).
async function readLimited(response: Response, limit: number) {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    body.set(chunk, at)
    at += chunk.length
  }
  return body
}

// Image types served as icons. SVG is allowed: the icon route's CSP stops its scripts.
const iconTypes = /^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml)$/
async function imageAt(url: string) {
  const hit = await follow(url)
  if (!hit?.response.ok) return null
  const type = (hit.response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!iconTypes.test(type)) return null
  const body = await readLimited(hit.response, 300_000)
  return body?.length ? { body, type } : null
}

// Icons a homepage declares (<link rel="icon" / "apple-touch-icon">), the biggest first.
async function declaredIcons(page: string) {
  const hit = await follow(page)
  if (!hit?.response.ok || !(hit.response.headers.get('content-type') ?? '').includes('text/html')) return []
  const bytes = await readLimited(hit.response, 1_000_000)
  if (!bytes) return []
  const html = new TextDecoder().decode(bytes)
  const icons = []
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1].toLowerCase() ?? ''
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1]
    if (!href || !/(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed)(\s|$)/.test(rel)) continue
    const size = Number(/\bsizes\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? (rel.includes('apple') ? 180 : 32))
    try {
      icons.push({ url: new URL(href.replace(/&amp;/g, '&'), hit.url).href, size })
    } catch {
      /* not a URL: skip this icon */
    }
  }
  return icons
    .filter((i) => i.url.startsWith('https://'))
    .sort((a, b) => b.size - a.size)
    .map((i) => i.url)
}

export async function serverIcon(host: string) {
  const hit = iconCache.get(host)
  // A found icon is kept a day; a miss only 5 minutes (it may be a network hiccup).
  if (hit && Date.now() - hit.at < (hit.body ? 24 * 3600_000 : 300_000)) return hit
  const main = host.split('.').slice(-2).join('.')
  // Public servers whose MCP host has no icon of its own: use the product's site.
  const site = publicServers.find((p) => new URL(p.url).hostname === host)?.site
  const origins = [...new Set([...(site ? [site] : []), `https://${host}`, `https://${main}`, `https://www.${main}`])]
  let found = { at: Date.now(), body: null as Uint8Array<ArrayBuffer> | null, type: '' }
  // The homepage's declared icon (usually sharper), then /favicon.ico, per origin.
  search: for (const origin of origins) {
    for (const url of [...(await declaredIcons(origin + '/')).slice(0, 3), origin + '/favicon.ico']) {
      const image = await imageAt(url)
      if (image) {
        found = { at: Date.now(), body: image.body as Uint8Array<ArrayBuffer>, type: image.type }
        break search
      }
    }
  }
  iconCache.set(host, found)
  return found
}
