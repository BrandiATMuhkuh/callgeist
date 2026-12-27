// /healthz and the start-up self-check behind it.
import { sql } from '../db.ts'
import { port } from '../config.ts'
import { json, routes } from '../http/respond.ts'

// Health: set once the server has fetched its own pages after starting. Railway only
// switches traffic to a new deployment when /healthz answers 200, so a release whose
// pages do not build (or whose database does not answer) never replaces a working one.
const health: { ok: boolean; failures: string[] } = { ok: false, failures: ['starting'] }
const selfCheckPaths = [
  '/',
  '/docs',
  '/login',
  '/consent',
  '/developer',
  '/favicon.ico',
  '/icons/icon-512.png',
  '/index.md',
  '/docs.md',
  '/skills/callgeist/SKILL.md',
  '/.well-known/agent-skills/index.json',
  '/mcp/server-card',
]

export const healthRoutes = routes({
  '/healthz': async () => {
    const database = await sql`SELECT 1 AS ok`.then(
      () => true,
      () => false,
    )
    const ok = health.ok && database
    return json({ ok, failures: database ? health.failures : [...health.failures, 'database'] }, ok ? 200 : 503)
  },
})

// Fetch every page once (this also makes Bun bundle them). In production a failure
// stops the process, so the deployment fails its health check and is not used.
export async function selfCheck() {
  health.failures = []
  for (const path of selfCheckPaths) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' }).catch((e) => ({
      status: 0,
      statusText: e.message,
    }))
    if (response.status !== 200) health.failures.push(`${path} -> ${response.status} ${response.statusText}`)
  }
  health.ok = health.failures.length === 0
  if (!health.ok) {
    console.error('Self-check failed:', health.failures.join('; '))
    if (process.env.NODE_ENV !== 'development') process.exit(1)
  }
}
