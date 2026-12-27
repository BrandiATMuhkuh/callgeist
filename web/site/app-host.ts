// The App page: one app in a sandboxed iframe, talking to Callgeist through an MCP Apps AppBridge.
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'
import type { McpUiHostStyles } from '@modelcontextprotocol/ext-apps'
import type { TextContent } from '@modelcontextprotocol/client'
import { hostTheme, hostStyles } from '../shared/host-style.ts'
import { call, tool } from './api.ts'
import { withCsp, type AppCsp } from './app-csp.ts'
import { $ } from '../shared/dom.ts'
import { errorText } from './ui.ts'
import { loadDiscovery } from './state.ts'

let activeBridge: AppBridge | undefined

export async function showApp(id: string) {
  const view = $('#appView')
  $('#appError').textContent = ''
  $('#appTitle').textContent = ''
  view.replaceChildren()
  // A connected server's app is named prefix__tool; a saved app has a UUID.
  const server = id.includes('__') ? id.slice(0, id.indexOf('__')) : undefined
  try {
    const d = await loadDiscovery()
    const initial = await tool('open_app', server ? { name: id } : { id })
    if (initial.isError) throw Error((initial.content[0] as TextContent | undefined)?.text ?? 'The app failed.')
    const info = initial._meta?.['callgeist.com/app'] as { title?: string } | undefined
    const definition: { id: string; title: string } = server
      ? { id, title: info?.title ?? id }
      : JSON.parse((initial.content[0] as TextContent).text)
    $('#appTitle').textContent = definition.title
    document.title = definition.title + ' · Callgeist'
    // open_app always names its UI resource; a missing one throws here as before.
    const uri = (d.tools.find((t) => t.name === 'open_app') as { _meta: { ui: { resourceUri: string } } })._meta.ui
      .resourceUri
    const response = await fetch('/read', { method: 'POST', body: JSON.stringify({ uri }) })
    if (!response.ok) throw Error(await response.text())
    const [resource]: { text: string; _meta?: { ui?: { csp?: AppCsp } } }[] = await response.json()
    await activeBridge?.close()
    const frame = document.createElement('iframe')
    frame.sandbox = 'allow-scripts'
    frame.title = definition.title
    view.replaceChildren(frame)
    const bridge = new AppBridge(
      null,
      { name: 'callgeist', version: '1' },
      { serverTools: {} },
      { hostContext: { theme: hostTheme, styles: hostStyles as McpUiHostStyles } },
    )
    activeBridge = bridge
    bridge.oncalltool = (params) => {
      // A server app calls its own server's tools and resources, nothing else.
      if (server) {
        const target = String(params.arguments?.name ?? '')
        if (params.name === 'call_tool' && target.startsWith(server + '__')) return call(params)
        if (params.name === 'read_tool_resource' && params.arguments?.prefix === server) return call(params)
        throw Error('Invalid app call: ' + params.name)
      }
      // Apps may call any proxied tool, through standard MCP Apps tools/call.
      if (params.name.includes('__') || params.name === 'search_tools') {
        return call({
          name: 'call_app_tool',
          arguments: { id: definition.id, name: params.name, arguments: params.arguments ?? {} },
        })
      }
      if (
        !['run_app_panel', 'get_app_html', 'call_app_tool'].includes(params.name) ||
        params.arguments?.id !== definition.id
      )
        throw Error('Invalid app call: ' + params.name)
      return call(params)
    }
    bridge.onsizechange = ({ height }) => {
      if (height) frame.style.height = height + 12 + 'px'
    }
    bridge.oninitialized = async () => {
      await bridge.sendToolInput({ arguments: server ? { name: id, arguments: {} } : { id: definition.id } })
      await bridge.sendToolResult(initial)
    }
    await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!))
    frame.srcdoc = withCsp(resource.text, resource._meta?.ui?.csp)
  } catch (e) {
    $('#appError').textContent = errorText(e)
  }
}
