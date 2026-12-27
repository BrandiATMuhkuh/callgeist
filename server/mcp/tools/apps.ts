// The app tools: create, list, open, edit and delete saved apps, and what an app page calls.
import { z } from 'zod'
import { appRows, definition, html, panel, summary, title, type App, type AppDefinition } from '../app-store.ts'
import { appTitle, type Session } from '../connections.ts'
import { failure, text } from '../result.ts'
import { openToolApp, serverApps } from '../server-apps.ts'
import { viewerUri } from '../views.ts'
import { invoke } from './call.ts'
import { modelOnly, toInputSchema } from './define.ts'

const appId = z.uuid()
// What the app tools take; each schema checks the fields of its own tool.
interface AppInput extends Partial<AppDefinition> {
  id?: string
  index?: number
  name?: string
  arguments?: Record<string, unknown>
}
export const appSchemas: Record<string, z.ZodType<AppInput>> = {
  create_app: definition,
  list_apps: z.strictObject({}),
  open_app: z
    .strictObject({
      id: appId.optional(),
      name: z.string().min(3).optional(),
      arguments: z.record(z.string(), z.json()).optional(),
    })
    .refine((v) => Boolean(v.id) !== Boolean(v.name), 'Pass id (a saved app) or name (a server app).'),
  get_app: z.strictObject({ id: appId }),
  update_app: z.strictObject({
    id: appId,
    title: title.optional(),
    panels: z.array(panel).max(24).optional(),
    html: html.optional(),
    tools: z.array(z.string()).max(64).optional(),
  }),
  delete_app: z.strictObject({ id: appId }),
  run_app_panel: z.strictObject({ id: appId, index: z.int().nonnegative() }),
  get_app_html: z.strictObject({ id: appId }),
  call_app_tool: z.strictObject({
    id: appId,
    name: z.string().min(1),
    arguments: z.record(z.string(), z.json()).optional(),
  }),
}
const appDescriptions: Record<string, string> = {
  create_app:
    'Save and display an MCP App that can use any tool in Callgeist: panels (one saved tool call each) or a custom HTML app.',
  list_apps:
    'List apps: saved apps (id) and the apps of connected servers (name, e.g. vercel__get-budget-data). Open either with open_app.',
  open_app:
    "Display an app to the user: a saved app by id, or a connected server's app by name (e.g. vercel__get-budget-data, " +
    "from list_apps or search_tools) with that tool's arguments.",
  get_app: "Read an app's full definition, including its HTML, so it can be edited.",
  update_app: 'Edit an app and display it. Pass only the fields to change; each replaces the saved value.',
  delete_app: 'Delete an app.',
  run_app_panel: 'Run one saved panel.',
  get_app_html: "Load a custom app's HTML.",
  call_app_tool: 'Call any Callgeist tool from inside an app.',
}
const appOnly = new Set(['run_app_panel', 'get_app_html', 'call_app_tool'])
export const appTools = Object.entries(appSchemas).map(([name, schema]) => ({
  name,
  description: appDescriptions[name],
  inputSchema: toInputSchema(schema),
  _meta: {
    ui: {
      ...(['create_app', 'open_app', 'update_app'].includes(name) && { resourceUri: viewerUri }),
      ...(appOnly.has(name) && { visibility: ['app'] }),
      ...(modelOnly.has(name) && { visibility: ['model'] }),
    },
  },
}))

export async function handleApp(session: Session, name: string, args: unknown) {
  const { userId } = session
  const input = appSchemas[name].parse(args ?? {})
  const load = async (id: string): Promise<App | undefined> => {
    const row = await appRows.get(userId, id)
    return row && { id, ...JSON.parse(row.definition) }
  }
  const save = async (id: string, app: unknown) => {
    const valid = definition.parse(app)
    await appRows.put(userId, id, JSON.stringify(valid))
    return text(summary({ id, ...valid }))
  }
  if (name === 'create_app') return save(crypto.randomUUID(), input)
  if (name === 'list_apps')
    return text(
      (await appRows.list(userId))
        .map((r) => {
          const app: AppDefinition = JSON.parse(r.definition)
          return {
            id: r.id,
            title: app.title,
            tools: app.tools ?? [...new Set((app.panels ?? []).map((p) => p.tool))],
          }
        })
        .sort((a, b) => a.title.localeCompare(b.title))
        .concat(
          serverApps(session.connections).map((t) => ({
            id: t.name,
            name: t.name,
            title: appTitle(t),
            tools: [t.name],
          })),
        ),
    )
  if (name === 'open_app' && input.name) return openToolApp(session, { name: input.name, arguments: input.arguments })
  const app = input.id && (await load(input.id))
  if (!app) return failure('Unknown app')
  const { id, ...current } = app
  if (name === 'open_app') return text(summary(app))
  if (name === 'get_app') return text(app)
  if (name === 'update_app') {
    const { id: _, ...changes } = input
    return save(id, { ...current, ...changes })
  }
  if (name === 'delete_app') {
    await appRows.remove(userId, id)
    return text({ deleted: id })
  }
  if (name === 'get_app_html') return app.html ? text({ id, html: app.html }) : failure('Not a custom HTML app')
  if (name === 'call_app_tool') return invoke(session, input.name ?? '', input.arguments)
  const p = app.panels?.[input.index ?? -1]
  return p ? invoke(session, p.tool, p.arguments) : failure('Unknown panel')
}
