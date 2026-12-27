// Callgeist: `bun index.ts`. One process, one SQLite file, nothing else to install.
//   CALLGEIST_URL        public address (default http://localhost:4400)
//   CALLGEIST_DATA       folder for callgeist.sqlite and the secret (default ./data)
//   CALLGEIST_SIGNUPS    "off" closes new account creation
//   PORT                 listen port (default: the port in CALLGEIST_URL, else 4400)
//   BETTER_AUTH_SECRET   optional; otherwise generated once into CALLGEIST_DATA
//
// Account-key login, OAuth for MCP clients (DCR and CIMD), the explorer page,
// connections to other MCP servers, and the stateless /mcp endpoint.
// The routes live in server/routes/, one file per purpose.
import { getMigrations } from 'better-auth/db/migration'
import { auth, baseURL, resource } from './server/auth/auth.ts'
import { migrateKeys } from './server/auth/keys.ts'
import { sql, storage, keepLastLogin } from './server/db.ts'
import { httpsOnly } from './server/https-only.ts'
import { publicRoutes } from './server/public.ts'
import { port } from './server/config.ts'
import { redirect } from './server/http/respond.ts'
import { accountRoutes } from './server/routes/account.ts'
import { accountCloseRoutes } from './server/routes/account-close.ts'
import { connectionRoutes } from './server/routes/connections.ts'
import { explorerRoutes } from './server/routes/explorer.ts'
import { healthRoutes, selfCheck } from './server/routes/health.ts'
import { mcpRoutes } from './server/routes/mcp-endpoint.ts'
import { oauthRoutes } from './server/routes/oauth.ts'
import { pageRoutes, strictPages } from './server/routes/pages.ts'
import { serverIconRoutes } from './server/routes/server-icon.ts'
import { staticRoutes } from './server/routes/static.ts'

await (await getMigrations(auth.options)).runMigrations()
await migrateKeys()
await keepLastLogin()

Bun.serve({
  port,
  hostname: process.env.HOST ?? (baseURL.startsWith('http://localhost') ? '127.0.0.1' : '0.0.0.0'),
  routes: httpsOnly(
    {
      ...healthRoutes,
      ...oauthRoutes,
      ...mcpRoutes,
      ...staticRoutes,
      ...serverIconRoutes,
      ...pageRoutes,
      ...publicRoutes,
      ...accountRoutes,
      ...accountCloseRoutes,
      ...explorerRoutes,
      ...connectionRoutes,
    },
    { baseURL, port, strictPages, development: process.env.NODE_ENV === 'development' },
  ),
  // Hot reload (Bun rebuilds the pages and reloads the browser) only for `bun run dev`.
  development: process.env.NODE_ENV === 'development' ? { hmr: true } : false,
  fetch: () => redirect('/'),
})
const [{ n: accounts }] = await sql`SELECT count(*) AS n FROM "user"`

await selfCheck()
console.log(
  `Callgeist on ${baseURL}  ·  MCP: ${resource}  ·  data: ${storage.file} (${storage.existing ? 'existing' : 'new'} database, ${accounts} accounts)`,
)
