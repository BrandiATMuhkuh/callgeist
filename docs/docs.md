# Callgeist docs

Callgeist is a hosted MCP server that combines many MCP servers behind one link and lets AI build apps across them. This page is for people and for agents. A Markdown version is at {{BASE}}/docs.md.

## Connect your AI

Callgeist's MCP link is **{{BASE}}/mcp** (streamable HTTP, OAuth 2.1). The first time, your AI opens a Callgeist login: log in with Google, a passkey or your account key, or create a free account (no email; you get an account key, keep it in a password manager). Then you allow the AI's access.

| AI                            | How                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| Claude (web, desktop, mobile) | Settings → Connectors → Add custom connector → paste {{BASE}}/mcp                                 |
| ChatGPT                       | On chatgpt.com: Plugins → Add → Add custom MCP server → paste {{BASE}}/mcp, Authentication: OAuth |
| Claude Code                   | `claude mcp add --transport http callgeist {{BASE}}/mcp`                                          |
| Codex                         | `codex mcp add callgeist --url {{BASE}}/mcp` then `codex mcp login callgeist`                     |
| Gemini CLI                    | `gemini mcp add --transport http callgeist {{BASE}}/mcp`                                          |
| Cursor                        | [Add to Cursor]({{CURSOR}})                                                                       |
| VS Code                       | [Add to VS Code]({{VSCODE}})                                                                      |
| LM Studio                     | [Add to LM Studio]({{LMSTUDIO}})                                                                  |
| Goose                         | [Add to Goose]({{GOOSE}})                                                                         |
| Zed                           | settings: `"context_servers": { "callgeist": { "url": "{{BASE}}/mcp" } }`                         |

Add only Callgeist to your AI. Every other MCP server goes into Callgeist, so all your AIs share them.

## Add your MCP servers

- **Let your AI do it.** Say "Move my MCP servers to Callgeist." The AI reads your local MCP configs (Claude Code, Codex, Cursor, Claude Desktop), adds each remote server with `add_server`, and offers to remove them from the local configs afterwards. It passes only the server URL, never tokens or keys.
- **In the chat.** Ask "Show my Callgeist servers." The Servers app opens in the chat: paste a link to add a server, sign in with one click, remove servers.
- **On the website.** {{BASE}} → Add server.

Remote (https) MCP servers only. Local command (stdio) servers cannot run in Callgeist.

**Change a server** with **Edit** on Connections: rename it (its tools and your apps follow), change its link, add headers for servers that take an API key (stored encrypted, values never shown again), or sign in again. Your AI can rename or change the link with `update_server`; API keys are only entered on the website.

### Try it with public servers

These work without signing in. Add them with one click on the website (Connections → Try with public servers), or paste the link into Add server:

| Server          | Link                                   | Good for                                   |
| --------------- | -------------------------------------- | ------------------------------------------ |
| Microsoft Learn | `https://learn.microsoft.com/api/mcp`  | Microsoft docs and code samples            |
| AWS Knowledge   | `https://knowledge-mcp.global.api.aws` | AWS docs, which regions have which service |
| DeepWiki        | `https://mcp.deepwiki.com/mcp`         | Questions about any public GitHub repo     |
| Context7        | `https://mcp.context7.com/mcp`         | Current docs for code libraries            |
| Cloudflare Docs | `https://docs.mcp.cloudflare.com/mcp`  | The Cloudflare docs                        |
| Exa             | `https://mcp.exa.ai/mcp`               | Web search and reading pages               |
| Hugging Face    | `https://huggingface.co/mcp`           | Models and datasets                        |
| GitMCP          | `https://gitmcp.io/docs`               | Docs and code of any GitHub project        |

They are run by others and free services can add limits. Then ask your AI, for example: "Build me a Callgeist app that compares how AWS and Microsoft document serverless functions."

## Build apps

Ask your AI for an app across your servers: "Build me a Callgeist app that shows …". The AI finds tools with `search_tools`, tries them with `call_tool`, and saves the result with `create_app`. Apps open in the chat (MCP Apps) and at {{BASE}}/apps, and keep working in every AI.

## MCP tools

| Tool                                                                         | What it does                                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_tools`                                                               | Search every tool of every connected server; returns names, descriptions and input schemas.                                                                                                  |
| `call_tool`                                                                  | Run a tool by name (`<server>__<tool>`).                                                                                                                                                     |
| `list_servers`                                                               | Connected servers with status and tool count (opens the Servers app).                                                                                                                        |
| `add_server`                                                                 | Add a remote MCP server by URL; asks the user to sign in when needed.                                                                                                                        |
| `update_server`                                                              | Rename a server (its tools and your apps follow) or point it at another URL.                                                                                                                 |
| `remove_server`                                                              | Disconnect a server and delete its stored sign-in.                                                                                                                                           |
| `create_app`, `update_app`, `open_app`, `list_apps`, `get_app`, `delete_app` | Save, edit, show and manage apps. `open_app` also shows a connected server's own app (MCP Apps) by its name, like `vercel__get-budget-data`; `search_tools` and `list_apps` find both kinds. |

Resources and skills published by your servers are forwarded as well (`resources/list`, `skills/list`).

## Troubleshooting

Callgeist lists every AI that has access in **Settings → AI assistants with access**, with when it last connected. If an AI you connected is missing there, its sign-in never finished.

### The AI says it has no Callgeist tools

- **Start a new chat.** Most AIs load their tools when a chat starts; a chat that was open before you connected stays without them.
- **Refresh the tools.** ChatGPT: Plugins → callgeist → Refresh tools. Claude: Settings → Connectors → Callgeist → Disconnect and connect again.
- **Pick Callgeist in the chat.** ChatGPT uses a plugin only when it is turned on for the chat (the + menu, or name it).

### ChatGPT: use chatgpt.com, not the Mac app's MCP page

Add Callgeist on **chatgpt.com** (Plugins → Add → Add custom MCP server). The ChatGPT desktop app picks it up from your account.

The desktop app's own **Plugins → MCPs → Connect to a custom MCP** page configures Codex, the coding agent inside the app, not ChatGPT chats. That is why Callgeist then lists the connection as **Codex**. Its settings are saved in `~/.codex/config.toml`.

### ChatGPT doesn't know a new Callgeist tool

ChatGPT keeps the tool list from when you added Callgeist. After Callgeist gets a new tool, open **Settings → Apps → Callgeist** in ChatGPT and click **Refresh** (or disconnect and connect again), then start a new chat. Your servers and apps stay; they live in Callgeist.

### ChatGPT: which authentication setting?

Choose **OAuth** and leave the advanced OAuth settings as ChatGPT discovered them. Callgeist supports Client ID Metadata Documents (CIMD), which ChatGPT prefers; if a plugin was set to Dynamic Client Registration (DCR) by hand, delete it and add it again. "No authentication" does not work: Callgeist needs to know whose servers to use.

### The login asks me to create an account

AI login windows often open without your saved browser data, so Callgeist does not recognise you. Choose **Yes, log in**, then use your passkey or your account key. If you created an account by mistake, nothing is lost: choose **Log in to it instead** on the key screen. If you already used both accounts, open **Settings → Merge accounts** in the one you keep and enter a key of the other: its servers, apps and passkeys move over.

### Google, account key or passkey?

An **account key** (`cg_…`) logs you in anywhere: no email, no password. A **passkey** adds Touch ID / Face ID login on a device. You never need both, but you can have several of each: in Settings, **Add key** makes another key (for example one per password manager), and each key is listed by its first letters so you can remove one you no longer trust. **Link Google** in Settings lets you log in with your Google account too; Callgeist stores only Google's account ID, no email. Your last way to log in can't be removed. Keep at least one key in a password manager; nobody can recover a lost key.

### Codex or Claude Code: "authentication required"

Run `codex mcp login callgeist` (Codex) or `/mcp` → callgeist → Authenticate (Claude Code). Check the entry with `codex mcp list` or `claude mcp list`: the URL must be exactly `{{BASE}}/mcp`, with no trailing space.

### The connection disappears from my Codex config

Tools that manage `~/.codex/config.toml` (for example a desktop app that syncs its own block of MCP servers) can remove entries saved inside their block. Keep the `[mcp_servers.callgeist]` entry outside any block marked as managed.

### Start over cleanly

1. Remove Callgeist from the AI (ChatGPT: Plugins → callgeist → Delete; Claude: Connectors → Remove; Codex: `codex mcp remove callgeist`).
2. On Callgeist, **Settings → AI assistants with access** → Remove access.
3. Add it again as in [Connect your AI](#connect-your-ai), then start a new chat.

## Discovery (for developers and agents)

Everything starts from one unauthenticated request:

```
curl -i -X POST {{BASE}}/mcp -H 'content-type: application/json' -d '{}'
```

1. **401** with `WWW-Authenticate: Bearer resource_metadata="{{BASE}}/.well-known/oauth-protected-resource/mcp"`.
2. **Protected resource metadata** (RFC 9728) names the authorization server: `{{BASE}}/api/auth`.
3. **Authorization server metadata** (RFC 8414): `{{BASE}}/.well-known/oauth-authorization-server/api/auth`. OAuth 2.1 with PKCE (S256). Clients identify with a Client ID Metadata Document (preferred) or register dynamically.
4. **Server card**: `{{BASE}}/mcp/server-card` (name, icons, remotes, supported protocol versions).
5. **For agents**: this page as Markdown (`{{BASE}}/docs.md`, or `Accept: text/markdown` on any page), the skill `{{BASE}}/skills/callgeist/SKILL.md` (index: `{{BASE}}/.well-known/agent-skills/index.json`), and `{{BASE}}/llms.txt`.

Protocol versions: 2026-07-28 (preferred) and 2025-11-25.

## Security

- Sign-ins to your servers are stored encrypted (AES-256-GCM) and never shown to the AI.
- Callgeist only connects to public internet addresses.
- AI clients get scoped OAuth access, which you can remove in Settings at any time.
- Log in with a passkey (Touch ID, Face ID, Windows Hello, security key) or your account key. Nobody can recover a lost key; in Settings you can add more keys and remove any of them.

## Self-hosting

Callgeist is one Bun process with one SQLite file. Run `bun index.ts` in the `server` folder; set `CALLGEIST_URL` to its public address.
