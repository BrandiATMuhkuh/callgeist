// Icons for AI clients and servers, and servers' display names.
import { publicServers } from '../../shared/public-servers.ts'
import { el } from '../shared/dom.ts'
import { pretty } from './ui.ts'

export const titleOf = (prefix: string) => publicServers.find((p) => p.prefix === prefix)?.name ?? pretty(prefix)

// The logo of a well-known AI client (Claude, ChatGPT, Codex…); a letter for others.
const aiBrands: [RegExp, string][] = [
  [/claude code/i, 'claude-code'],
  [/claude/i, 'claude'],
  [/codex/i, 'codex'],
  [/chatgpt|openai/i, 'chatgpt'],
  [/cursor/i, 'cursor'],
  [/visual studio code|vs ?code/i, 'vscode'],
  [/gemini/i, 'gemini'],
  [/copilot/i, 'copilot'],
]
export function aiIcon(parent: Element, name: string, className = 'ico') {
  const brand = aiBrands.find(([pattern]) => pattern.test(name))?.[1]
  const box = el(
    parent,
    'span',
    brand ? '' : name.trim().charAt(0).toUpperCase(),
    className + (brand ? ' brand-ico' : ''),
  )
  if (brand) {
    const img = new Image()
    img.alt = ''
    img.src = '/brand/' + brand + '.svg'
    box.append(img)
  }
  return box
}

// A server's icon, fetched by Callgeist (/server-icon/<host>); a letter until it loads.
export function serverIcon(parent: Element, prefix: string, url: string) {
  const box = el(parent, 'span', titleOf(prefix).charAt(0), 'ico')
  const img = new Image()
  img.alt = ''
  img.onload = () => {
    if (img.naturalWidth > 1) box.replaceChildren(img)
  }
  img.src = '/server-icon/' + encodeURIComponent(new URL(url).hostname)
  return box
}
