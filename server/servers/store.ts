// The user's connections and pending sign-ins in SQLite. Every query is async (Bun.sql).
import type { Tool } from '@modelcontextprotocol/client'
import { sql, seal } from '../db.ts'
import type { LoginData } from './login.ts'

export interface ConnectionRow {
  user_id: string
  prefix: string
  url: string
  oauth: string | null
  tools: string
  instructions: string | null
  error: string | null
  protocol: string | null
  updated_at: number | bigint
}
interface PendingRow {
  state: string
  user_id: string
  prefix: string
  url: string
  oauth: string
  redirect: string | null
  created_at: number | bigint
}

// How long a started sign-in stays valid. Long enough for "the AI shows you a link".
export const signInWindow = 30 * 60_000

export const rows = {
  list: async (userId: string) =>
    await sql<ConnectionRow[]>`SELECT * FROM cg_connection WHERE user_id = ${userId} ORDER BY prefix`,
  get: async (userId: string, prefix: string): Promise<ConnectionRow | undefined> =>
    (await sql<ConnectionRow[]>`SELECT * FROM cg_connection WHERE user_id = ${userId} AND prefix = ${prefix}`)[0],
  upsert: async (
    userId: string,
    prefix: string,
    url: string,
    oauth: string,
    tools: string,
    instructions: string | null,
    error: string | null,
  ) =>
    await sql`
    INSERT INTO cg_connection (user_id, prefix, url, oauth, tools, instructions, error, updated_at)
    VALUES (${userId}, ${prefix}, ${url}, ${oauth}, ${tools}, ${instructions}, ${error}, ${Date.now()})
    ON CONFLICT (user_id, prefix) DO UPDATE SET url = excluded.url, oauth = excluded.oauth, tools = excluded.tools,
      instructions = excluded.instructions, error = excluded.error, updated_at = excluded.updated_at`,
  saveProtocol: async (userId: string, prefix: string, protocol: string | null) =>
    await sql`UPDATE cg_connection SET protocol = ${protocol} WHERE user_id = ${userId} AND prefix = ${prefix}`,
  saveOAuth: async (userId: string, prefix: string, oauth: string) =>
    await sql`UPDATE cg_connection SET oauth = ${oauth}, updated_at = ${Date.now()} WHERE user_id = ${userId} AND prefix = ${prefix}`,
  saveTools: async (userId: string, prefix: string, tools: string, instructions: string | null) =>
    await sql`
    UPDATE cg_connection SET tools = ${tools}, instructions = ${instructions}, error = NULL, updated_at = ${Date.now()}
    WHERE user_id = ${userId} AND prefix = ${prefix}`,
  remove: async (userId: string, prefix: string) =>
    await sql`DELETE FROM cg_connection WHERE user_id = ${userId} AND prefix = ${prefix}`,
  pendingAdd: async (state: string, userId: string, prefix: string, url: string, oauth: string, redirect: string) =>
    await sql`
    INSERT INTO cg_pending_login (state, user_id, prefix, url, oauth, redirect, created_at)
    VALUES (${state}, ${userId}, ${prefix}, ${url}, ${oauth}, ${redirect}, ${Date.now()})`,
  pendingGet: async (state: string): Promise<Pick<PendingRow, 'user_id' | 'redirect' | 'created_at'> | undefined> =>
    (await sql<PendingRow[]>`SELECT user_id, redirect, created_at FROM cg_pending_login WHERE state = ${state}`)[0],
  // Only the user who started the sign-in can use it up (someone else opening the link can't cancel it).
  pendingTake: async (userId: string, state: string): Promise<PendingRow | undefined> =>
    (
      await sql<PendingRow[]>`DELETE FROM cg_pending_login WHERE state = ${state} AND user_id = ${userId} RETURNING *`
    )[0],
  pendingExpire: async () => await sql`DELETE FROM cg_pending_login WHERE created_at < ${Date.now() - signInWindow}`,
}

export async function listConnections(userId: string) {
  return (await rows.list(userId)).map((row) => ({
    prefix: row.prefix,
    url: row.url,
    error: row.error,
    instructions: row.instructions,
    protocol: row.protocol,
    tools: JSON.parse(row.tools),
    updatedAt: Number(row.updated_at),
  }))
}

export async function saveConnection(
  userId: string,
  prefix: string,
  url: string,
  oauth: LoginData,
  tools: Tool[],
  instructions: string | undefined,
  error: string | null = null,
) {
  return rows.upsert(userId, prefix, url, await seal(oauth), JSON.stringify(tools), instructions ?? null, error)
}

// A new name for a server: its tools are now name__tool, so saved apps that call them are updated.
export async function renameServer(userId: string, from: string, to: string) {
  const uses = new RegExp(`(?<![A-Za-z0-9_-])${from}__`, 'g')
  await sql.begin(async (tx) => {
    await tx`UPDATE cg_connection SET prefix = ${to} WHERE user_id = ${userId} AND prefix = ${from}`
    for (const app of await tx<
      { id: string; definition: string }[]
    >`SELECT id, definition FROM cg_app WHERE user_id = ${userId}`) {
      const updated = app.definition.replace(uses, `${to}__`)
      if (updated !== app.definition)
        await tx`UPDATE cg_app SET definition = ${updated} WHERE user_id = ${userId} AND id = ${app.id}`
    }
  })
}
