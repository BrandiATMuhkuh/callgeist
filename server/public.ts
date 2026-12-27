// Everything Callgeist publishes without a login, for people and for agents:
// Markdown versions of the pages (/index.md, /docs.md, also via Accept: text/markdown),
// the Callgeist agent skill (/skills/callgeist/SKILL.md, indexed at
// /.well-known/agent-skills/index.json and served over MCP as skill://callgeist),
// the MCP server card (/mcp/server-card), llms.txt and robots.txt.
// One source: the Markdown files in ./docs, with {{BASE}} etc. filled in.
import { baseURL, resource } from './auth/auth.ts'

const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64')
const vscodeLink =
  'vscode:mcp/install?' + encodeURIComponent(JSON.stringify({ name: 'callgeist', type: 'http', url: resource }))

// One-click "add Callgeist" links for clients that have them (others: see the docs).
export const installLinks = {
  cursor:
    'cursor://anysphere.cursor-deeplink/mcp/install?' +
    new URLSearchParams({ name: 'callgeist', config: base64({ url: resource }) }),
  vscode: 'https://vscode.dev/redirect?url=' + encodeURIComponent(vscodeLink),
  lmstudio: 'lmstudio://add_mcp?' + new URLSearchParams({ name: 'callgeist', config: base64({ url: resource }) }),
  goose:
    'goose://extension?' +
    new URLSearchParams({
      url: resource,
      type: 'streamable_http',
      id: 'callgeist',
      name: 'Callgeist',
      description: 'All your MCP servers behind one link',
    }),
}

const fill = (text: string) =>
  text
    .replaceAll('{{BASE}}', baseURL)
    .replaceAll('{{CURSOR}}', installLinks.cursor)
    .replaceAll('{{VSCODE}}', installLinks.vscode)
    .replaceAll('{{LMSTUDIO}}', installLinks.lmstudio)
    .replaceAll('{{GOOSE}}', installLinks.goose)
const read = async (path: string) => fill(await Bun.file(new URL('../docs/' + path, import.meta.url)).text())

export const pages = { index: await read('index.md'), docs: await read('docs.md') }
const docsHtml = Bun.markdown.html(pages.docs)

// The skill, with the digest and size agents use to verify it.
const skillText = await read('skills/callgeist/SKILL.md')
const skillDigest = 'sha256:' + new Bun.CryptoHasher('sha256').update(skillText).digest('hex')
const skillBytes = new TextEncoder().encode(skillText).length
const frontmatter = Object.fromEntries(
  skillText
    .split('---')[1]
    .trim()
    .split('\n')
    .map((line) => {
      const at = line.indexOf(':')
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()]
    }),
)
export const skillUri = 'skill://callgeist/SKILL.md'
export const skill = {
  uri: skillUri,
  frontmatter: { name: frontmatter.name, description: frontmatter.description },
  resources: [{ uri: skillUri, digest: skillDigest, size: skillBytes }],
}
export const skillFile = { uri: skillUri, mimeType: 'text/markdown', text: skillText }

// Agents ask for Markdown with Accept: text/markdown (and not HTML first).
export function wantsMarkdown(req: Request) {
  const accept = req.headers.get('accept') ?? ''
  const at = (type: string) => {
    const i = accept.indexOf(type)
    return i < 0 ? Infinity : i
  }
  return at('text/markdown') < at('text/html')
}
// Where the Markdown version of an HTML page is, for the Link header.
export const markdownLink = (path: string) =>
  `<${baseURL}${path}>; rel="alternate"; type="text/markdown", <${baseURL}/.well-known/agent-skills/index.json>; rel="agent-skills", <${baseURL}/mcp/server-card>; rel="mcp-server-card"`

function markdown(text: string, canonical: string) {
  return new Response(text, {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      vary: 'Accept',
      link: `<${baseURL}${canonical}>; rel="canonical"`,
      'x-markdown-tokens': String(Math.ceil(text.length / 4)),
      'cache-control': 'public, max-age=60',
    },
  })
}
const json = (value: unknown) =>
  Response.json(value, { headers: { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } })

export const markdownFor = { '/': () => markdown(pages.index, '/'), '/docs': () => markdown(pages.docs, '/docs') }

export const publicRoutes = {
  '/index.md': () => markdown(pages.index, '/'),
  '/docs.md': () => markdown(pages.docs, '/docs'),
  // The docs page's body, rendered from docs.md (the page itself is docs.html).
  '/docs/content': () =>
    new Response(docsHtml, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } }),
  '/skills/callgeist/SKILL.md': () => markdown(skillText, '/skills/callgeist/SKILL.md'),
  // Agent Skills discovery (agentskills.io, v0.2.0).
  '/.well-known/agent-skills/index.json': () =>
    json({
      $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
      skills: [
        {
          name: skill.frontmatter.name,
          type: 'skill-md',
          description: skill.frontmatter.description,
          url: '/skills/callgeist/SKILL.md',
          digest: skillDigest,
        },
      ],
    }),
  // MCP Server Card (SEP-2127), at the recommended <server URL>/server-card.
  '/mcp/server-card': () =>
    json({
      name: 'com.callgeist/callgeist',
      title: 'Callgeist',
      version: '0.1.0',
      description:
        'All your MCP servers behind one link. Search and call their tools, add servers, and build apps that combine them, in any AI.',
      websiteUrl: baseURL,
      icons: [{ src: baseURL + '/icons/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] }],
      remotes: [{ type: 'streamable-http', url: resource, supportedProtocolVersions: ['2026-07-28', '2025-11-25'] }],
    }),
  '/llms.txt': () =>
    new Response(
      [
        '# Callgeist',
        '',
        '> All your MCP servers behind one link. AI builds apps across them, in any AI.',
        '',
        `Base URL: ${baseURL}`,
        '',
        '## Docs',
        '',
        '- [Overview](/index.md): what Callgeist is and how to start',
        '- [Docs](/docs.md): connect your AI, add servers, build apps, MCP tools, troubleshooting, security',
        '- [Skill](/skills/callgeist/SKILL.md): how an agent uses Callgeist',
        '',
        '## MCP',
        '',
        `- [MCP server](${resource}): streamable HTTP, OAuth 2.1`,
        '- [Server card](/mcp/server-card)',
        '',
      ].join('\n'),
      { headers: { 'content-type': 'text/plain; charset=utf-8' } },
    ),
  '/robots.txt': () =>
    new Response(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /connections/',
        'Disallow: /account/',
        'Content-Signal: search=yes, ai-input=yes, ai-train=yes',
        '',
      ].join('\n'),
      { headers: { 'content-type': 'text/plain; charset=utf-8' } },
    ),
}
