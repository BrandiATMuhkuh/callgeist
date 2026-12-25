# Callgeist: your artifacts belong to you

Callgeist lets your AI build apps that read from all your MCP servers at once, like invoices from Xero next to issues from Linear. The apps live in Callgeist, not in one AI, so they open the same in Claude, ChatGPT, Codex, Cursor and others. As a side effect, Callgeist is also an MCP proxy: one link, {{BASE}}/mcp, for all your servers.

- **One link for every AI.** Add {{BASE}}/mcp once. Servers you add later come with it.
- **Apps across servers.** Your AI builds apps that read from several MCP servers at once and saves them in Callgeist.
- **No lock-in.** Servers, sign-ins and apps stay in Callgeist and work in each AI.
- **Your AI subscription.** Apps are built by the AI you already pay for. Callgeist has no model of its own.
- **Encrypted or self-hosted.** Sign-ins to your servers are encrypted at rest. Callgeist is one small open-source server you can run yourself.

## Get started

1. Add {{BASE}}/mcp to your AI as a remote MCP server (custom connector). It asks you to log in or create a free account: no email, just an account key.
2. Ask your AI: "Move my MCP servers to Callgeist." It reads your local MCP configs and adds each remote server with the `add_server` tool. You sign in to each server once.
3. Ask for an app: "Show me customers with late invoices next to their open Linear issues."

## For agents

- Docs: {{BASE}}/docs.md
- Skill: {{BASE}}/skills/callgeist/SKILL.md (index: {{BASE}}/.well-known/agent-skills/index.json)
- MCP server: {{BASE}}/mcp (OAuth 2.1; server card: {{BASE}}/mcp/server-card)
- Create an account (browser): {{BASE}}/login?new
