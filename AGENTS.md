# AGENTS.md

Instructions for AI agents (and people) working on Callgeist.

## Prime goal: Bun first

**Use Bun for everything Bun can do.** Before adding a package, a tool or a `node:` import, check whether Bun 1.5 already has it. It usually does. A new dependency needs a reason that Bun can't cover; say it in the commit message.

| Need                            | Use                                                                     | Not                      |
| ------------------------------- | ----------------------------------------------------------------------- | ------------------------ |
| Run TypeScript                  | `bun index.ts` (no build step, `.ts` everywhere, no `.js` source files) | tsc, ts-node, tsx        |
| Type check                      | `bun check` (reads `tsconfig.json`, whole project)                      | tsc, typescript package  |
| Lint                            | `bun lint` (`--fix`, `--type-aware`)                                    | eslint, oxlint           |
| Format                          | `bun fmt` (`--check` in CI)                                             | prettier                 |
| Test                            | `bun test`                                                              | jest, vitest             |
| HTTP server, routes, WebSockets | `Bun.serve` with `routes`                                               | express, hono, ws        |
| Web UI                          | HTML imports in `Bun.serve` (Bun bundles the page's `.ts` and CSS)      | vite, webpack            |
| Bundling                        | `Bun.build`                                                             | esbuild, rollup          |
| Database                        | `bun:sqlite` / `Bun.sql`                                                | better-sqlite3, pg, knex |
| Passwords, hashing              | `Bun.password`, `Bun.hash`, Web Crypto                                  | bcrypt, node:crypto      |
| Files                           | `Bun.file`, `Bun.write`                                                 | fs                       |
| Shell                           | `` Bun.$`…` ``                                                          | execa, child_process     |
| `.env`                          | Loaded by Bun automatically                                             | dotenv                   |
| Single binary                   | `bun compile` (experimental)                                            | pkg, nexe                |
| Packages                        | `bun install`, `bun add`, `bunx`                                        | npm, npx, yarn, pnpm     |

Use web standards (`fetch`, `Request`, `Response`, `URL`, Web Crypto, `structuredClone`) where Bun doesn't have its own API. No `node:` imports.

When unsure what Bun can do, read the docs at https://bun.com/docs and the release notes at https://bun.com/blog, not what you remember: Bun moves fast.

## Commands

```sh
bun install
bun run dev      # http://localhost:4400, hot reload
bun check        # type check, must pass
bun lint
bun fmt          # format (settings in bunfig.toml)
bun test
bun run build    # dist/callgeist, one executable (bun compile); Railway runs this
bun run deploy   # callgeist.com only: smoke test, Railway, live check
```

`--hot` doesn't pick up changes to `.md` files or top-level awaits: restart the dev server.

Don't add a `check` script to `package.json`: it would shadow `bun check`.

## Layout

Small files, one purpose each, named for what they do. **No barrel files**: no file that only re-exports, no `index.ts` inside a folder. Import from the file that defines the thing.

- `index.ts`: start-up only. Routes live in `server/routes/*.ts`, each exporting a route table.
- `server/`: everything that runs on the server (`auth/`, `http/`, `mcp/`, `servers/`, `routes/`, `icons/`).
- `web/`: one folder per page (`.html` with its `.ts` and `.css`); `web/shared/` for what pages share; `web/apps/` for the MCP App pages shown inside AI clients (bundled into one inline page each, see `server/mcp/app-pages.ts`).
- `shared/`: code used by both the server and the web UI.
- `assets/`, `docs/`: files the server reads. The executable embeds them (`scripts/build.ts`), so read them by a path relative to `import.meta.url`/`import.meta.dir`.

## Project rules

- **MCP:** follow the newest MCP spec (2026-07-28) from the primary source, no deprecated features. For client registration, prefer client ID metadata documents (CIMD) over dynamic registration (DCR stays as a fallback only).
- **Fixed tool set:** `/mcp` offers Callgeist's own small set of tools (search, call, apps, servers). The tools of the user's servers are reached through them, never listed one by one.
- **One MCP server for the user:** Callgeist is the only MCP server a user adds. Never write other servers into a user's local AI config.
- **Apps are made by AI:** no manual "create app" UI.
- **UI style:** warm, light look: ivory background, clay accent `#c15f3c`, Newsreader for headings, Geist for text. No dark theme. Plain HTML, CSS and TypeScript, no UI framework.
- **Secrets:** never commit secrets, `.env` files or `data/`. `BETTER_AUTH_SECRET` also encrypts stored tokens; losing it loses every connection.
- **Safety:** reach user-supplied URLs only through `server/safe-fetch.ts` (public addresses only).

## Code style

Terse TypeScript, no semicolons, single quotes, 2-space indent. Strict types: no `any` and no `@ts-ignore` without a comment saying why. Comments explain why, not what.
