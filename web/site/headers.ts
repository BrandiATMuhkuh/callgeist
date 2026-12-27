// "Name: value" lines, as typed in the Add and Edit dialogs.
export function parseHeaders(text: string) {
  const headers: Record<string, string> = {}
  for (const line of text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)) {
    const colon = line.indexOf(':')
    if (colon < 1) throw Error('Write headers as Name: value, one per line.')
    headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim()
  }
  return headers
}
