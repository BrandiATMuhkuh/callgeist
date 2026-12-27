// The developer page's tool form: fields from the tool's input schema, then call it and show the result.
import type { CallToolResult, Tool } from '@modelcontextprotocol/client'
import { $, el } from '../shared/dom.ts'
import { postJson } from './requests.ts'

interface SchemaField {
  type?: string
  default?: string
  description?: string
}

export function selectTool(tool: Tool, selected: HTMLButtonElement) {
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
