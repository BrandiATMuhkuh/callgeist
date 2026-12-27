// Forwards the resources and skills of the user's servers, under Callgeist's own URIs.
import { SkillsClient, SKILLS_EXTENSION_ID } from '@modelcontextprotocol/client/ext/skills'
import { z } from 'zod'
import type { Client } from '@modelcontextprotocol/client'
import type { Skill, SkillResourceEntry } from '@modelcontextprotocol/client/ext/skills'
import type { Server, Resource, ReadResourceResult, TextResourceContents } from '@modelcontextprotocol/server'

export const extensions = { [SKILLS_EXTENSION_ID]: {} }
const cache = { ttlMs: 0, cacheScope: 'private' }
const instructionsUri = (prefix: string) => 'callgeist://instructions/' + prefix

function methodMissing(error: unknown) {
  if (!(error instanceof Error)) return false
  if ('code' in error && error.code === -32601) return true
  const body = error.message.match(/^Error POSTing to endpoint: (.*)$/s)?.[1]
  if (!body) return false
  try {
    return JSON.parse(body).error?.code === -32601
  } catch {
    return false
  }
}

// Put the provider in the path so even case-sensitive prefixes stay distinct.
// Keep the original file hierarchy for relative references in skill manifests.
export function wrap(prefix: string, uri: string) {
  if (uri.startsWith('skill://')) return 'skill://callgeist/' + prefix + '/' + uri.slice(8)
  return 'callgeist://resources/' + prefix + '/' + uri
}

function wrapSkill(prefix: string, skill: Skill): Skill {
  const file = <T extends { uri: string }>(item: T): T => ({ ...item, uri: wrap(prefix, item.uri) })
  return { ...file(skill), resources: Array.isArray(skill.resources) ? skill.resources.map(file) : skill.resources }
}

async function pages<K extends string, P extends Record<K, unknown[]> & { nextCursor?: string }>(
  list: (params: { cursor?: string }, options: { timeout: number }) => Promise<P>,
  key: K,
) {
  const items: P[K][number][] = []
  const seen = new Set<string | undefined>()
  let cursor: string | undefined
  do {
    if (seen.has(cursor) || seen.size >= 100) throw Error('Invalid or excessive pagination')
    seen.add(cursor)
    const page = await list({ cursor }, { timeout: 10000 })
    items.push(...page[key])
    cursor = page.nextCursor
  } while (cursor)
  return items
}

// A resource Callgeist serves itself (the app viewers).
export interface LocalEntry {
  resource: Resource
  read(): Promise<ReadResourceResult>
}

// `own` is Callgeist's own skill ({ skill, file }): listed first, read like a resource.
export function registerResources(
  server: Pick<Server, 'setRequestHandler'>,
  sources: Map<string, Client>,
  visible: (prefix: string) => boolean,
  local: LocalEntry[],
  own?: { skill: Skill & { resources: SkillResourceEntry[] }; file: TextResourceContents },
) {
  const entries = () => [...sources].filter(([prefix]) => visible(prefix))
  function resolve(uri: string) {
    const match = /^(skill:\/\/callgeist|callgeist:\/\/resources)\/([^/]+)\/(.+)$/.exec(uri)
    const client = match && sources.get(match[2])
    if (!match || !client || !visible(match[2])) throw Error('Unknown resource')
    const [, kind, prefix, path] = match
    return { client, prefix, original: kind.startsWith('skill:') ? 'skill://' + path : path }
  }
  async function collect<T>(method: string, read: (prefix: string, client: Client) => Promise<T[]>, optional = false) {
    const errors: Record<string, string> = {}
    const lists = await Promise.all(
      entries().map(async ([prefix, client]) => {
        try {
          return await read(prefix, client)
        } catch (e) {
          if (!optional || !methodMissing(e))
            errors[prefix] = method + ' · ' + (e instanceof Error ? e.message : String(e))
          return []
        }
      }),
    )
    return { items: lists.flat(), errors }
  }
  const skills = () =>
    collect('skills/list', async (prefix, client) => {
      const result = await new SkillsClient(client).list({}, { timeout: 10000 })
      return result.skills.map((skill) => wrapSkill(prefix, skill))
    })
  server.setRequestHandler('skills/list', { params: z.looseObject({}).optional() }, async () => {
    const { items, errors } = await skills()
    return { ...cache, skills: [...(own ? [own.skill] : []), ...items], _meta: { errors } }
  })
  server.setRequestHandler('skills/get', { params: z.looseObject({ uri: z.string() }) }, async ({ uri }) => {
    if (own && uri === own.skill.uri) return { ...cache, skill: own.skill }
    const { client, original, prefix } = resolve(uri)
    const { skill } = await new SkillsClient(client).get(original)
    return { ...cache, skill: wrapSkill(prefix, skill) }
  })
  server.setRequestHandler('resources/templates/list', async () => {
    const { items, errors } = await collect(
      'resources/templates/list',
      async (prefix, client) => {
        if (!client.getServerCapabilities()?.resources) return []
        const templates = await pages(client.listResourceTemplates.bind(client), 'resourceTemplates')
        return templates.map((t) => ({ ...t, name: prefix + '__' + t.name, uriTemplate: wrap(prefix, t.uriTemplate) }))
      },
      true,
    )
    return { resourceTemplates: items, _meta: { errors } }
  })
  server.setRequestHandler('resources/list', async () => {
    const { items, errors } = await collect(
      'resources/list',
      async (prefix, client) => {
        if (!client.getServerCapabilities()?.resources) return []
        const resources = await pages(client.listResources.bind(client), 'resources')
        return resources.map((r) => ({ ...r, name: prefix + '__' + r.name, uri: wrap(prefix, r.uri) }))
      },
      true,
    )
    const byUri = new Map(items.map((item) => [item.uri, item]))
    const listing = await skills()
    for (const skill of listing.items) {
      const files: { uri: string; size?: number }[] = Array.isArray(skill.resources) ? skill.resources : [skill]
      for (const file of files) {
        const { prefix } = resolve(file.uri)
        const entry = file.uri === skill.uri
        const resource: Resource = byUri.get(file.uri) ?? {
          uri: file.uri,
          name: prefix + '__' + skill.frontmatter.name + '/' + file.uri.slice(skill.uri.lastIndexOf('/') + 1),
          size: file.size,
        }
        if (entry)
          Object.assign(resource, {
            title: (skill.frontmatter.metadata as { name?: string } | undefined)?.name ?? skill.frontmatter.name,
            mimeType: 'text/markdown',
            description: skill.frontmatter.description,
          })
        byUri.set(file.uri, resource)
      }
    }
    const instructions = entries()
      .filter(([, client]) => client.getInstructions())
      .map(([prefix]) => ({
        uri: instructionsUri(prefix),
        name: prefix + '__server-instructions',
        title: 'Server instructions',
        mimeType: 'text/markdown',
        description: 'Usage instructions published by ' + prefix + ' during MCP discovery.',
      }))
    const ownSkill = own
      ? [
          {
            uri: own.skill.uri,
            name: 'callgeist__SKILL.md',
            title: 'Using Callgeist',
            mimeType: 'text/markdown',
            description: own.skill.frontmatter.description,
            size: own.skill.resources[0].size,
          },
        ]
      : []
    return {
      resources: [...ownSkill, ...instructions, ...local.map((entry) => entry.resource), ...byUri.values()],
      _meta: { errors, skillErrors: listing.errors },
    }
  })
  server.setRequestHandler('resources/read', async ({ params }) => {
    if (own && params.uri === own.skill.uri) return { contents: [own.file] }
    const entry = local.find((item) => item.resource.uri === params.uri)
    if (entry) return entry.read()
    if (params.uri.startsWith('callgeist://instructions/')) {
      const prefix = params.uri.slice('callgeist://instructions/'.length)
      const text = visible(prefix) && sources.get(prefix)?.getInstructions()
      if (!text) throw Error('Unknown resource')
      return { contents: [{ uri: params.uri, mimeType: 'text/markdown', text }] }
    }
    const { prefix, original, client } = resolve(params.uri)
    const result = await client.readResource({ uri: original })
    return { ...result, contents: result.contents.map((c) => ({ ...c, uri: wrap(prefix, c.uri) })) }
  })
}
