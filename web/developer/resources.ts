// The developer page's resources and skills, as a file tree; pick a file to read it.
import type { ReadResourceResult, Resource } from '@modelcontextprotocol/client'
import { $, el } from '../shared/dom.ts'
import { postJson } from './requests.ts'

// A resource's place in the tree: server, kind (Skills, Resources…), then its path.
function resourcePath(resource: Resource) {
  const skill = /^skill:\/\/callgeist\/([^/]+)\/(.+)$/.exec(resource.uri)
  if (skill) return [skill[1], 'Skills', ...skill[2].split('/')]
  const instructions = /^callgeist:\/\/instructions\/([^/]+)$/.exec(resource.uri)
  if (instructions) return [instructions[1], 'Server instructions']
  const remote = /^callgeist:\/\/resources\/([^/]+)\//.exec(resource.uri)
  if (remote) return [remote[1], 'Resources', resource.title || resource.name.slice(remote[1].length + 2)]
  return ['callgeist', resource.title || resource.name]
}
let activeFile: HTMLButtonElement | undefined

export async function showResources() {
  try {
    const { resources, errors } = await postJson<{ resources: Resource[]; errors: Record<string, string> }>(
      '/resources',
      {},
    )
    const files = $('#files')
    const skills = resources.filter((r) => /(^|\/)SKILL\.md([?#]|$)/i.test(r.uri)).length
    $('#fileStatus').textContent = [
      resources.length + ' resources · ' + skills + ' skills',
      ...Object.entries(errors).map(([n, e]) => n + ': ' + e),
    ].join(' · ')
    const folders = new Map<string, HTMLDivElement>()
    for (const resource of resources) {
      const path = resourcePath(resource)
      const name = path.pop()!
      let parent: HTMLElement = files
      for (const [depth, folder] of path.entries()) {
        const key = JSON.stringify(path.slice(0, depth + 1))
        if (!folders.has(key)) {
          const node = el(parent, 'details')
          node.open = depth < 2
          el(node, 'summary', folder)
          folders.set(key, el(node, 'div'))
        }
        parent = folders.get(key)!
      }
      const button = el(parent, 'button', name)
      button.onclick = async () => {
        activeFile?.removeAttribute('aria-current')
        activeFile = button
        button.setAttribute('aria-current', 'true')
        $('#fileTitle').textContent = resource.title || name
        $('#fileDescription').textContent = resource.description || resource.uri
        const preview = $('#preview')
        preview.hidden = false
        preview.textContent = 'Reading…'
        try {
          const contents = await postJson<ReadResourceResult['contents']>('/read', { uri: resource.uri })
          if (activeFile === button)
            preview.textContent = contents
              .map((c) => ('text' in c ? c.text : undefined) ?? '[Binary · ' + (c.mimeType ?? 'unknown') + ']')
              .join('\n')
        } catch (e) {
          if (activeFile === button) preview.textContent = e instanceof Error ? e.message : String(e)
        }
      }
    }
  } catch (e) {
    $('#fileStatus').textContent = e instanceof Error ? e.message : String(e)
  }
}
