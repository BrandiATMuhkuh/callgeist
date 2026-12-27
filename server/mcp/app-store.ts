// Saved apps (stored per user): what an app definition may hold, and its rows in SQLite.
import { z } from 'zod'
import { sql } from '../db.ts'

export const title = z.string().trim().min(1).max(100)
export const panel = z.strictObject({
  title: title.optional(),
  tool: z.string().min(1),
  arguments: z.record(z.string(), z.json()).optional(),
})
export const html = z.string().min(1).max(500_000)
export const definition = z
  .strictObject({
    title,
    panels: z.array(panel).max(24).optional().describe('Simple mode: one card per saved tool call.'),
    html: html
      .optional()
      .describe(
        'Custom mode: a self-contained HTML document (inline <style>/<script>, no external URLs). ' +
          'Scripts call `await callgeist.callTool(name, args)` (returns the MCP result; `callgeist.json(result)` parses it). ' +
          'Standard MCP Apps tools/call also works. Any Callgeist tool may be called; credentials stay on the server. ' +
          'Style it with the MCP Apps host variables so it matches Callgeist (light warm ivory, flat, 1px borders): var(--color-background-primary|secondary|tertiary), ' +
          'var(--color-text-primary|secondary|tertiary|success|danger|warning), var(--color-border-primary|secondary), var(--font-sans), var(--font-mono), var(--border-radius-md|lg). ' +
          'They are already set on :root, with the page background and font.',
      ),
    tools: z.array(z.string()).max(64).optional().describe('Optional: tools the HTML uses, for documentation.'),
  })
  .refine((a) => a.panels?.length || a.html, 'Provide panels or html.')
export type AppDefinition = z.output<typeof definition>
export type App = AppDefinition & { id: string }

interface AppRow {
  id: string
  definition: string
}
export const appRows = {
  list: async (userId: string): Promise<AppRow[]> =>
    await sql`SELECT id, definition FROM cg_app WHERE user_id = ${userId}`,
  get: async (userId: string, id: string): Promise<Pick<AppRow, 'definition'> | undefined> =>
    (await sql`SELECT definition FROM cg_app WHERE user_id = ${userId} AND id = ${id}`)[0],
  put: async (userId: string, id: string, definition: string) =>
    await sql`
    INSERT INTO cg_app (user_id, id, definition, updated_at) VALUES (${userId}, ${id}, ${definition}, ${Date.now()})
    ON CONFLICT (user_id, id) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at`,
  remove: async (userId: string, id: string) => await sql`DELETE FROM cg_app WHERE user_id = ${userId} AND id = ${id}`,
}
export const summary = ({ html, ...app }: App) => ({ ...app, ...(html && { html: true }) })
