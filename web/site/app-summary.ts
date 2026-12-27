// The user's apps as list_apps answers them, and how an app shows in a list: icon and "uses" line.
import type { TextContent } from '@modelcontextprotocol/client'
import { tool } from './api.ts'
import { el } from '../shared/dom.ts'
import { serverIcon, titleOf } from './icons.ts'
import { connected, loadDiscovery, state } from './state.ts'
import type { AppSummary } from './types.ts'

export const listApps = async (): Promise<AppSummary[]> =>
  JSON.parse(((await tool('list_apps')).content[0] as TextContent).text)

// A saved app's first letter; a connected server's app shows that server's logo.
export function appIcon(parent: HTMLElement, app: AppSummary, className: string) {
  const prefix = app.id.includes('__') ? app.id.slice(0, app.id.indexOf('__')) : ''
  const url = prefix && state.discovery?.providers[prefix]?.url
  if (url) serverIcon(parent, prefix, url).className = className + ' server-app-ico'
  else el(parent, 'div', app.title.trim().charAt(0).toUpperCase(), className)
}

// "Uses" line of an app: each server it calls, with that server's logo.
export async function sourcesLine(line: HTMLElement, app: AppSummary) {
  const prefixes = [...new Set(app.tools.filter((t) => t.includes('__')).map((t) => t.split('__')[0]))]
  if (!prefixes.length) {
    line.textContent = 'Callgeist'
    return
  }
  const urls = Object.fromEntries(
    connected(await loadDiscovery().catch(() => ({ providers: {} }))).map(([prefix, p]) => [prefix, p.url]),
  )
  for (const prefix of prefixes) {
    const item = el(line, 'span', '', 'source')
    if (urls[prefix]) serverIcon(item, prefix, urls[prefix])
    el(item, 'span', titleOf(prefix))
  }
}
