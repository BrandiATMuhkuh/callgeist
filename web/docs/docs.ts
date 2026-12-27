// The docs page renders docs.md (as HTML from /docs/content) and builds the contents list.
// Both are in docs.html.
import { phoneMenu } from '../shared/menu.ts'

const doc = document.getElementById('doc')!
const toc = document.getElementById('toc')!
const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

// Logged in: the same header as the rest of the app (Connections, Apps, Settings, Docs, Add server).
// Logged out: Docs, Log in, Add to your AI. Until then both stay hidden (see docs.html).
const loggedOut = () => {
  document.getElementById('docsNav')!.hidden = false
  document.getElementById('docsEnd')!.hidden = false
}
fetch('/account/info').then((r) => {
  if (!r.ok) return loggedOut()
  const nav = document.getElementById('docsNav')!
  nav.replaceChildren()
  nav.classList.add('app')
  for (const [href, label] of [
    ['/connections', 'Connections'],
    ['/apps', 'Apps'],
    ['/settings', 'Settings'],
    ['/docs', 'Docs'],
  ]) {
    const a = document.createElement('a')
    a.href = href
    a.textContent = label
    if (href === '/docs') a.setAttribute('aria-current', 'page')
    nav.append(a)
  }
  nav.hidden = false
  phoneMenu() // logged out there is only one tab, so no menu
  document.getElementById('docsUser')!.hidden = false
}, loggedOut)

const response = await fetch('/docs/content')
doc.innerHTML = response.ok
  ? await response.text()
  : '<p>Could not load the docs. The Markdown version is at <a href="/docs.md">/docs.md</a>.</p>'
for (const heading of doc.querySelectorAll('h2')) {
  heading.id = slug(heading.textContent)
  const link = document.createElement('a')
  link.href = '#' + heading.id
  link.textContent = heading.textContent
  toc.append(link)
}
// A Copy button on every code block.
for (const block of doc.querySelectorAll('pre')) {
  const button = document.createElement('button')
  button.className = 'copy-code'
  button.textContent = 'Copy'
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(block.querySelector('code')?.textContent ?? block.textContent)
    } catch {
      /* clipboard denied: nothing to do */
    }
    button.textContent = 'Copied'
    setTimeout(() => {
      button.textContent = 'Copy'
    }, 1500)
  }
  block.append(button)
}
for (const heading of doc.querySelectorAll('h3')) heading.id = slug(heading.textContent)
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
