// The fetch every downstream connection uses: public addresses only, answers size-capped,
// and one shared refresh per rotating refresh token.
import { safeFetch } from '../safe-fetch.ts'
import { checkRemote } from './urls.ts'

// Rotating refresh tokens: share one refresh between parallel calls (see proxy-test).
const refreshes = new Map<string, Promise<Response>>()
// A connected server's answer is cut off past this size, so no server can make Callgeist
// hold gigabytes in memory. MCP Apps' pages are a few hundred KB.
const maxResponse = 16 * 1024 * 1024
function capped(response: Response) {
  if (!response.body) return response
  let size = 0
  const limit = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.length
      if (size > maxResponse) controller.error(Error(`The server's answer is over ${maxResponse >> 20} MB.`))
      else controller.enqueue(chunk)
    },
  })
  return new Response(response.body.pipeThrough(limit), response)
}
export function remoteFetch(input: string | URL | Request, init?: RequestInit) {
  checkRemote(typeof input === 'object' && 'url' in input ? input.url : input)
  const send = () => safeFetch(input, init).then(capped)
  const body =
    init?.body instanceof URLSearchParams
      ? init.body
      : typeof init?.body === 'string'
        ? new URLSearchParams(init.body)
        : undefined
  const token = body?.get('grant_type') === 'refresh_token' && body.get('refresh_token')
  if (!token) return send()
  if (!refreshes.has(token)) {
    const pending = send()
    refreshes.set(token, pending)
    pending.finally(() => setTimeout(() => refreshes.delete(token), 60_000)).catch(() => {})
  }
  return refreshes.get(token)!.then((response) => response.clone())
}
