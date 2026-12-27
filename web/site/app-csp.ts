// The viewer's content security policy, as MCP Apps hosts apply it: from the resource's
// _meta.ui.csp (the domains connected servers' app pages declare), nothing else.
export interface AppCsp {
  connectDomains?: string[]
  resourceDomains?: string[]
  frameDomains?: string[]
}
export function withCsp(html: string, csp: AppCsp = {}) {
  // Only https://host[:port] sources, so a server can't widen the policy or add directives.
  const safe = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i
  const list = (domains?: string[]) =>
    (domains ?? [])
      .filter((d) => safe.test(d))
      .map((d) => ' ' + d)
      .join('')
  const res = list(csp.resourceDomains)
  const policy =
    `default-src 'none'; script-src 'unsafe-inline'${res}; style-src 'unsafe-inline'${res}; ` +
    `img-src data: blob:${res}; font-src data:${res}; media-src data: blob:${res}; ` +
    `connect-src${list(csp.connectDomains) || " 'none'"}; frame-src${list(csp.frameDomains) || " 'none'"}`
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy.replaceAll('"', '&quot;')}">`
  const charset = /<meta charset="?utf-8"?\s*\/?>/i
  return charset.test(html) ? html.replace(charset, (m) => m + meta) : meta + html
}
