# Callgeist

One MCP server for all of your MCP servers. Connect Linear, Notion, Microsoft Learn and others once; Claude, Codex and ChatGPT then reach all of them through a single URL.

Hosted at [callgeist.com](https://www.callgeist.com). This repository is the whole server, so you can run your own.

## Why run your own

Callgeist stores the OAuth tokens of the servers you connect. Whoever runs it can use them. If that should be you, run it yourself.

## Run it

Requires [Bun](https://bun.sh) 1.5 or newer.

```sh
bun install
bun run dev        # http://localhost:4400, reloads on change
```

Open http://localhost:4400, create an account, and add `http://localhost:4400/mcp` to your MCP client (Claude Code, Codex, Cursor, …). ChatGPT needs a public HTTPS address; see [Deploy](#deploy).

### One executable

Build Callgeist into a single file and run it anywhere, without Bun or `node_modules` on the server:

```sh
git clone https://github.com/BrandiATMuhkuh/callgeist && cd callgeist
bun install
bun run build      # dist/callgeist: Bun's ahead-of-time compiler, pages and assets embedded
./dist/callgeist   # http://localhost:4400; the database and secret go to ./data
```

No Bun installed? `npx bun install` and `npx bun run build` do the same.

The executable starts without a JIT and needs about a third of the memory of `bun index.ts`. It contains no settings or secrets: those come from the environment (or a `.env` next to it) when it starts. Build it on the system it runs on, since `bun compile` doesn't cross-compile (for a Linux server, build on Linux or in a container).

## Configuration

All variables are optional. Copy `.env.example` to `.env` (Bun loads it on its own) or set them in your host.

| Variable                                   | Default                                  |                                                                                    |
| ------------------------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------- |
| `CALLGEIST_URL`                            | `http://localhost:4400`                  | Public address, e.g. `https://callgeist.example.com`                               |
| `CALLGEIST_DATA`                           | `./data`                                 | Folder for the SQLite database and the generated secret                            |
| `CALLGEIST_SIGNUPS`                        | on                                       | `off` stops new accounts; existing keys keep working                               |
| `PORT`                                     | from `CALLGEIST_URL`                     | Listen port                                                                        |
| `HOST`                                     | `127.0.0.1` on localhost, else `0.0.0.0` | Listen address                                                                     |
| `BETTER_AUTH_SECRET`                       | generated into `CALLGEIST_DATA`          | Also encrypts the stored tokens: keep it, back it up                               |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | unset (no Google login)                  | A Google OAuth web client; redirect URI `<CALLGEIST_URL>/api/auth/callback/google` |
| `CALLGEIST_ALLOW_LOOPBACK`                 | off                                      | `1` lets the server reach MCP servers on localhost. For local tests only           |

Everything lives in one SQLite file. Back up `CALLGEIST_DATA` and you have backed up the server. Never commit `data/` or `.env`.

## How it works

- **One MCP endpoint, a fixed tool set.** `/mcp` offers search, call and app tools; the tools of the servers you connected are found with search and run through call, so your AI's context stays small.
- **Login.** An account is a random account key (`cg_…`) or a passkey. No email, no password. [Better Auth](https://better-auth.com) is the OAuth 2.1 authorization server for AI clients (client ID metadata documents first, dynamic registration as a fallback).
- **Your servers.** Callgeist connects to remote MCP servers over HTTPS on your behalf and keeps their tokens encrypted with `BETTER_AUTH_SECRET`. Only public internet addresses are reachable (`server/safe-fetch.ts`).
- **Apps.** MCP Apps (`@modelcontextprotocol/ext-apps`) that your AI makes are stored per account and shown in the web UI.

| Folder            |                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------ |
| `index.ts`        | Start-up: database, `Bun.serve` with every route, self-check                         |
| `server/routes/`  | The HTTP routes, one file per area (account, connections, `/mcp`, pages, icons…)     |
| `server/http/`    | Response helpers, origin and session guards, request log                             |
| `server/auth/`    | Better Auth setup and account keys                                                   |
| `server/mcp/`     | Callgeist's own MCP server: the tools (`tools/`), apps, MCP App pages                |
| `server/servers/` | Connecting to your MCP servers: sign-in, stored connections, calls                   |
| `server/`         | `db.ts` (SQLite schema, encryption), `safe-fetch.ts` (public addresses only)         |
| `web/`            | Web UI, one folder per page (Bun bundles each HTML file with its TypeScript and CSS) |
| `web/apps/`       | Callgeist's MCP App pages, shown inside AI clients                                   |
| `shared/`         | Code both the server and the web UI use                                              |
| `assets/`         | Icons, logos, favicon                                                                |
| `docs/`           | The docs served at `/docs` and the Callgeist skill                                   |
| `scripts/`        | `build.ts`: the single executable                                                    |

## Deploy

Any host that runs Bun and keeps a disk works. Set `CALLGEIST_URL` to the public HTTPS address and point `CALLGEIST_DATA` at the persistent disk.

`deploy.sh` and `.railway/railway.ts` are how callgeist.com is deployed on [Railway](https://railway.com): a smoke test of the exact commit, `railway up`, then a live check. To use them for your own Railway project, change the domain in `.railway/railway.ts` and run `LIVE=https://your.domain bun run deploy`. The bare domain callgeist.com only redirects to www, from Firebase Hosting (`redirect/firebase/`): Railway has no fixed IP for an A record, and the registrar doesn't serve ALIAS records.

## Contributing

Issues are welcome: bugs, ideas, MCP servers that don't work. Pull requests are closed to outside contributors for now; describe the change in an issue instead.

## License

[MIT](LICENSE). The MIT license covers the code, not the third-party logos.

## Trademarks

Callgeist is not affiliated with, endorsed by or sponsored by OpenAI, Anthropic, Google, Microsoft, GitHub, Cursor, Linear, Notion, Sentry, Slack, Stripe, Xero or any other company named here or shown in the app. Their names and logos are trademarks of their owners and are used only to say which products Callgeist works with.

The logo files in `brand/` come from CC0 collections (see `brand/LICENSE.md`). CC0 covers the files, not the trademarks. If you reuse them, follow each owner's brand guidelines: don't change the logos and don't suggest a partnership.
