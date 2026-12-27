// Developer tools: every raw MCP tool and resource of the account, callable by hand,
// plus the last requests this page sent. Same in-process MCP client as the app.
import type { Tool } from '@modelcontextprotocol/client'
import type { McpUiToolMeta } from '@modelcontextprotocol/ext-apps'
import { $, el } from '../shared/dom.ts'
import { phoneMenu } from '../shared/menu.ts'
import { trace } from './requests.ts'
import { showResources } from './resources.ts'
import { selectTool } from './tool-form.ts'

phoneMenu()

// What /app answers (see index.ts).
interface AppInfo {
  providers?: Record<string, { url: string; version?: string }>
  failures?: Record<string, string>
  tools: Tool[]
  version: string
}

const response = await fetch('/app')
if (response.status === 401) {
  location.replace('/login')
  await new Promise(() => {})
} // stop here while the browser leaves
const { providers = {}, failures = {}, tools, version }: AppInfo = await response.json()
const visible = tools.filter((t) => !(t._meta?.ui as McpUiToolMeta | undefined)?.visibility?.every((v) => v === 'app')) // _meta is untyped in the SDK
const prefixes: (string | null)[] = Object.keys(providers).sort()
$('#summary').textContent = 'MCP ' + version + ' · ' + visible.length + ' tools · ' + prefixes.length + ' servers'
if (visible.some((t) => !t.name.includes('__'))) prefixes.push(null)
for (const prefix of prefixes) {
  const own = visible.filter((t) => (t.name.includes('__') ? t.name.split('__')[0] : null) === prefix)
  const folder = el($('#groups'), 'details')
  const summary = el(folder, 'summary', prefix ?? 'callgeist')
  el(summary, 'small', String(own.length))
  const body = el(folder, 'div')
  const provider = providers[String(prefix)] // String(): same key lookup as before, null included
  el(
    body,
    'p',
    prefix ? [provider.url, provider.version].filter(Boolean).join(' · ') : 'Built in: search, call and apps',
    'meta',
  )
  for (const tool of own) {
    const button = el(body, 'button')
    button.type = 'button'
    button.title = tool.description ?? ''
    if (prefix) el(button, 'span', prefix + '__')
    button.append(prefix ? tool.name.slice(prefix.length + 2) : tool.name)
    button.onclick = () => selectTool(tool, button)
  }
}
for (const [prefix, reason] of Object.entries(failures)) {
  const folder = el($('#groups'), 'details')
  el(folder, 'summary', prefix + ' · unavailable')
  el(el(folder, 'div'), 'p', reason, 'meta')
}
trace()

await showResources()
