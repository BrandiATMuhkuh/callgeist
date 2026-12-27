// Requests the developer page sends, and the log of the last MCP requests it shows.
import { $ } from '../shared/dom.ts'

// The JSON the page's own endpoints answer with (see index.ts).
interface Trace {
  id: string | number
  method: string
  tool?: string
  input?: string
}

export async function trace() {
  const { requests }: { requests: Trace[] } = await (await fetch('/trace')).json()
  if (requests.length)
    $('#trace pre').textContent = requests
      .map((r) => ['#' + r.id, r.method, r.tool, r.input].filter(Boolean).join('   '))
      .join('\n')
}
export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) })
  trace()
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
