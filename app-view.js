import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'

const app = new App({ name: 'callgeist-viewer', version: '1.0.0' }, {})
const all = document.querySelector('header button')
const section = document.querySelector('section')

function render(result) {
  if (result.structuredContent) return JSON.stringify(result.structuredContent, null, 2)
  return result.content.map(c => {
    if (c.type !== 'text') return c.type + ' · ' + (c.mimeType ?? c.uri ?? '')
    try { return JSON.stringify(JSON.parse(c.text), null, 2) }
    catch { return c.text }
  }).join('\n')
}

// Custom mode: replace the viewer with the app's own HTML. Inline styles and scripts
// run in this sandboxed frame; tool calls go back through Callgeist via call_app_tool.
async function renderCustom(id) {
  const loaded = await app.callServerTool({ name: 'get_app_html', arguments: { id } })
  if (loaded.isError) throw Error(render(loaded))
  const { html } = JSON.parse(loaded.content[0].text)
  window.callgeist = {
    async callTool(name, args = {}) {
      const result = await app.callServerTool({ name: 'call_app_tool', arguments: { id, name, arguments: args } })
      if (result.isError) throw Error(render(result))
      return result
    },
    json(result) {
      if (result.structuredContent) return result.structuredContent
      const text = result.content?.find(c => c.type === 'text')?.text
      try { return JSON.parse(text) } catch { return text }
    }
  }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const node of document.head.querySelectorAll('style:not([data-base])')) node.remove()
  for (const node of doc.head.querySelectorAll('style')) document.head.append(node)
  document.body.replaceChildren(...doc.body.childNodes)
  // Parsed scripts are inert; re-create them in order so they run.
  for (const old of [...doc.head.querySelectorAll('script'), ...document.body.querySelectorAll('script')]) {
    const script = document.createElement('script')
    if (old.type) script.type = old.type
    script.textContent = old.textContent
    if (old.isConnected) old.replaceWith(script)
    else document.body.append(script)
  }
}

let rendered
app.ontoolresult = async initial => {
  const { id, title, panels = [], html } = JSON.parse(initial.content[0].text)
  if (html) {
    // A custom app may run its own MCP Apps handshake, which makes the host resend
    // the tool result. Render once so the app isn't replaced in a loop.
    if (rendered === id) return
    rendered = id
    try { await renderCustom(id) }
    catch (e) {
      document.querySelector('h1').textContent = title
      section.textContent = e.message
      section.className = 'failed'
    }
    return
  }
  document.querySelector('h1').textContent = title
  section.replaceChildren()
  let running = 0
  const actions = panels.map((panel, index) => {
    const card = document.createElement('article')
    card.innerHTML = '<h2></h2><code></code><footer><small>Ready</small><button>Run</button></footer><pre hidden></pre>'
    card.querySelector('h2').textContent = panel.title || panel.tool
    card.querySelector('code').textContent = panel.tool + ' ' + JSON.stringify(panel.arguments ?? {})
    const status = card.querySelector('small')
    const button = card.querySelector('button')
    const output = card.querySelector('pre')
    section.append(card)
    async function run() {
      if (button.disabled) return
      running++
      all.disabled = button.disabled = true
      status.textContent = 'Running…'
      output.hidden = true
      card.classList.remove('failed')
      try {
        const response = await app.callServerTool({ name: 'run_app_panel', arguments: { id, index } })
        if (response.isError) throw Error(render(response))
        output.textContent = render(response)
        status.textContent = 'Updated ' + new Date().toLocaleTimeString()
      } catch (e) {
        card.classList.add('failed')
        status.textContent = 'Error'
        output.textContent = e.message
      } finally {
        output.hidden = button.disabled = false
        button.textContent = 'Run again'
        running--
        all.disabled = running > 0
      }
    }
    button.onclick = run
    return run
  })
  all.disabled = false
  all.onclick = () => Promise.all(actions.map(run => run()))
}
// Take on the host's theme and style variables (MCP Apps hostContext).
function useHostStyle(context) {
  if (context?.theme) applyDocumentTheme(context.theme)
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables)
}
app.onhostcontextchanged = useHostStyle
app.connect().then(() => useHostStyle(app.getHostContext()))
