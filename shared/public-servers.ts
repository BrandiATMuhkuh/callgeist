// Public MCP servers that work without signing in: one click adds them, so a new
// account can try Callgeist (search, call, build an app) before connecting its own.
// site: where the logo comes from when the MCP host has none.
// Checked 2026-12-24: each answered initialize and tools/list with no login.
export const publicServers = [
  {
    prefix: 'microsoft',
    name: 'Microsoft Learn',
    url: 'https://learn.microsoft.com/api/mcp',
    what: 'Microsoft docs and code samples',
    ask: 'How do I deploy a container to Azure?',
  },
  {
    prefix: 'aws',
    site: 'https://aws.amazon.com',
    name: 'AWS Knowledge',
    url: 'https://knowledge-mcp.global.api.aws',
    what: 'AWS docs and which regions have which service',
    ask: 'Which AWS regions have Bedrock?',
  },
  {
    prefix: 'deepwiki',
    site: 'https://deepwiki.com',
    name: 'DeepWiki',
    url: 'https://mcp.deepwiki.com/mcp',
    what: 'Questions about any public GitHub repo',
    ask: 'How does routing work in oven-sh/bun?',
  },
  {
    prefix: 'context7',
    site: 'https://context7.com',
    name: 'Context7',
    url: 'https://mcp.context7.com/mcp',
    what: 'Current docs for code libraries',
    ask: 'Show the latest React useEffect docs.',
  },
  {
    prefix: 'cloudflare',
    site: 'https://www.cloudflare.com',
    name: 'Cloudflare Docs',
    url: 'https://docs.mcp.cloudflare.com/mcp',
    what: 'Search the Cloudflare docs',
    ask: 'How do Durable Objects store data?',
  },
  {
    prefix: 'exa',
    site: 'https://exa.ai',
    name: 'Exa',
    url: 'https://mcp.exa.ai/mcp',
    what: 'Web search and reading pages',
    ask: 'Find this week’s MCP news.',
  },
  {
    prefix: 'huggingface',
    name: 'Hugging Face',
    url: 'https://huggingface.co/mcp',
    what: 'Models and datasets on the Hub',
    ask: 'Tell me about the model openai/whisper-large-v3.',
  },
  {
    prefix: 'gitmcp',
    site: 'https://gitmcp.io',
    name: 'GitMCP',
    url: 'https://gitmcp.io/docs',
    what: 'Docs and code of any GitHub project',
    ask: 'Search the docs of honojs/hono for middleware.',
  },
]
