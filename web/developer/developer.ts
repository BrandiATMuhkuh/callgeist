// Developer tools: every raw MCP tool and resource of the account, callable by hand,
// plus the last requests this page sent. Same in-process MCP client as the app.
import type { CallToolResult, ReadResourceResult, Resource, Tool } from '@modelcontextprotocol/client'
import type { McpUiToolMeta } from '@modelcontextprotocol/ext-apps'
import { phoneMenu } from '../shared/menu.ts'

phoneMenu()

// The JSON the page's own endpoints answer with (see index.ts).
interface Trace {
  id: string | number
  method: string
  tool?: string
  input?: string
}
interface AppInfo {
  providers?: Record<string, { url: string; version?: string }>
  failures?: Record<string, string>
  tools: Tool[]
  version: string
}
interface SchemaField {
  type?: string
  default?: string
  description?: string
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector(selector) as T
function el<K extends keyof HTMLElementTagNameMap>(
  parent: Element | null | undefined,
  tag: K,
  text?: string,
  className?: string,
) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (className) node.className = className
  parent?.append(node)
  return node
}
async function trace() {
  const { requests }: { requests: Trace[] } = await (await fetch('/trace')).json()
  if (requests.length)
    $('#trace pre').textContent = requests
      .map((r) => ['#' + r.id, r.method, r.tool, r.input].filter(Boolean).join('   '))
      .join('\n')
}
async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) })
  trace()
  if (!response.ok) throw Error(await response.text())
  return response.json()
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

function selectTool(tool: Tool, selected: HTMLButtonElement) {
  for (const button of document.querySelectorAll('#groups button'))
    button.setAttribute('aria-pressed', String(button === selected))
  $('#toolHint').hidden = true
  const form = $<HTMLFormElement>('#toolForm')
  form.hidden = false
  form.querySelector('h3')!.textContent = tool.name
  $('#toolDescription').textContent = tool.description ?? ''
  const fields = $('#fields')
  const output = form.querySelector('pre')!
  const route = $('#route')
  fields.replaceChildren()
  output.hidden = true
  route.textContent = ''
  const schema = tool.inputSchema
  const entries = Object.entries(schema.properties ?? {}) as [string, SchemaField][] // JSON Schema, untyped in the SDK
  let read: () => Record<string, unknown>
  if (!entries.length) {
    el(fields, 'p', 'No input.', 'faint')
    read = () => ({})
  } else if (entries.every(([, field]) => field.type === 'string')) {
    for (const [key, field] of entries) {
      const label = el(fields, 'label', key)
      const input = el(label, 'input')
      input.name = key
      input.value = field.default ?? ''
      input.required = schema.required?.includes(key) ?? false
      input.placeholder = field.description || key
    }
    read = () => Object.fromEntries([...new FormData(form)].filter(([, value]) => value))
  } else {
    const label = el(fields, 'label', 'Arguments (JSON)')
    const input = el(label, 'textarea')
    input.rows = 6
    input.value = '{}'
    const details = el(fields, 'details')
    el(details, 'summary', 'Input schema').className = 'faint'
    el(details, 'pre', JSON.stringify(schema, null, 2), 'out')
    read = () => JSON.parse(input.value)
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const mine = form.onsubmit
    output.hidden = false
    output.textContent = 'Calling…'
    try {
      const result = await postJson<CallToolResult>('/call', { name: tool.name, arguments: read() })
      if (mine !== form.onsubmit) return
      const receipt = result._meta?.['callgeist.com/route'] as { provider: string; tool: string } | undefined // set by Callgeist's call_tool
      if (receipt) route.textContent = 'Routed by Callgeist → ' + receipt.provider + ' → ' + receipt.tool
      const first = result.content?.[0]
      const text = first?.type === 'text' ? first.text : undefined
      let value: unknown = result
      if (result.content?.length === 1 && text && !result.isError) {
        try {
          value = JSON.parse(text)
        } catch {
          value = text
        }
      }
      output.textContent =
        (result.isError ? 'Tool error\n' : '') + (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
    } catch (e) {
      if (mine === form.onsubmit) output.textContent = e instanceof Error ? e.message : String(e)
    }
  }
}

// Resources and skills, as a file tree.
function resourcePath(resource: Resource) {
  const skill = /^skill:\/\/callgeist\/([^/]+)\/(.+)$/.exec(resource.uri)
  if (skill) return [skill[1], 'Skills', ...skill[2].split('/')]
  const instructions = /^callgeist:\/\/instructions\/([^/]+)$/.exec(resource.uri)
  if (instructions) return [instructions[1], 'Server instructions']
  const remote = /^callgeist:\/\/resources\/([^/]+)\//.exec(resource.uri)
  if (remote) return [remote[1], 'Resources', resource.title || resource.name.slice(remote[1].length + 2)]
  return ['callgeist', resource.title || resource.name]
}
let activeFile: HTMLButtonElement | undefined
try {
  const { resources, errors } = await postJson<{ resources: Resource[]; errors: Record<string, string> }>(
    '/resources',
    {},
  )
  const files = $('#files')
  const skills = resources.filter((r) => /(^|\/)SKILL\.md([?#]|$)/i.test(r.uri)).length
  $('#fileStatus').textContent = [
    resources.length + ' resources · ' + skills + ' skills',
    ...Object.entries(errors).map(([n, e]) => n + ': ' + e),
  ].join(' · ')
  const folders = new Map<string, HTMLDivElement>()
  for (const resource of resources) {
    const path = resourcePath(resource)
    const name = path.pop()!
    let parent: HTMLElement = files
    for (const [depth, folder] of path.entries()) {
      const key = JSON.stringify(path.slice(0, depth + 1))
      if (!folders.has(key)) {
        const node = el(parent, 'details')
        node.open = depth < 2
        el(node, 'summary', folder)
        folders.set(key, el(node, 'div'))
      }
      parent = folders.get(key)!
    }
    const button = el(parent, 'button', name)
    button.onclick = async () => {
      activeFile?.removeAttribute('aria-current')
      activeFile = button
      button.setAttribute('aria-current', 'true')
      $('#fileTitle').textContent = resource.title || name
      $('#fileDescription').textContent = resource.description || resource.uri
      const preview = $('#preview')
      preview.hidden = false
      preview.textContent = 'Reading…'
      try {
        const contents = await postJson<ReadResourceResult['contents']>('/read', { uri: resource.uri })
        if (activeFile === button)
          preview.textContent = contents
            .map((c) => ('text' in c ? c.text : undefined) ?? '[Binary · ' + (c.mimeType ?? 'unknown') + ']')
            .join('\n')
      } catch (e) {
        if (activeFile === button) preview.textContent = e instanceof Error ? e.message : String(e)
      }
    }
  }
} catch (e) {
  $('#fileStatus').textContent = e instanceof Error ? e.message : String(e)
}
