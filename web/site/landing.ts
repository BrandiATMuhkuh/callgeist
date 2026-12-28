// The switchboard picture (landing page and home): wires from every AI and server to the
// Callgeist hub, with small requests travelling along them; plus sections that fade in
// once on scroll. Both stay still for people who prefer reduced motion.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const ns = 'http://www.w3.org/2000/svg'

export function draw(flow: HTMLElement | null) {
  if (!flow || flow.offsetParent === null) return
  const svg = flow.querySelector<SVGSVGElement>('svg.wires')!
  const box = flow.getBoundingClientRect()
  const hub = flow.querySelector('.hub')!.getBoundingClientRect()
  const hx = hub.left + hub.width / 2 - box.left,
    hy = hub.top + hub.height / 2 - box.top
  const stacked = getComputedStyle(flow).gridTemplateColumns.split(' ').length === 1
  svg.replaceChildren()
  svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`)
  let i = 0
  for (const chip of flow.querySelectorAll('.chip')) {
    const r = chip.getBoundingClientRect()
    const toServer = chip.closest<HTMLElement>('[data-side]')!.dataset.side === 'servers'
    let x, y, d
    if (stacked) {
      x = r.left + r.width / 2 - box.left
      y = (toServer ? r.top : r.bottom) - box.top
      const hubY = toServer ? hub.bottom - box.top : hub.top - box.top
      d = toServer
        ? `M${hx},${hubY} C${hx},${(hubY + y) / 2} ${x},${(hubY + y) / 2} ${x},${y}`
        : `M${x},${y} C${x},${(y + hubY) / 2} ${hx},${(y + hubY) / 2} ${hx},${hubY}`
    } else {
      x = (toServer ? r.left : r.right) - box.left
      y = r.top + r.height / 2 - box.top
      const hubX = toServer ? hub.right - box.left : hub.left - box.left
      d = toServer
        ? `M${hubX},${hy} C${(hubX + x) / 2},${hy} ${(hubX + x) / 2},${y} ${x},${y}`
        : `M${x},${y} C${(x + hubX) / 2},${y} ${(x + hubX) / 2},${hy} ${hubX},${hy}`
    }
    const wire = document.createElementNS(ns, 'path')
    wire.setAttribute('d', d)
    wire.setAttribute('class', 'wire')
    svg.append(wire)
    if (calm) continue
    // A request: AI -> hub on the left, hub -> server on the right, staggered.
    const packet = document.createElementNS(ns, 'circle')
    packet.setAttribute('r', '3')
    packet.setAttribute('class', toServer ? 'packet out' : 'packet')
    const move = document.createElementNS(ns, 'animateMotion')
    move.setAttribute('dur', '2.6s')
    move.setAttribute('begin', `-${(i * 0.53) % 2.6}s`) // already mid-flight, never parked at 0,0
    move.setAttribute('repeatCount', 'indefinite')
    move.setAttribute('path', d)
    move.setAttribute('keyPoints', '0;1')
    move.setAttribute('keyTimes', '0;1')
    move.setAttribute('calcMode', 'spline')
    move.setAttribute('keySplines', '.4 0 .2 1')
    packet.append(move)
    svg.append(packet)
    i++
  }
}

// Redraw whenever the picture changes size (also when it first becomes visible).
export function wire(flow: HTMLElement | null) {
  if (!flow || flow.dataset.wired) return draw(flow)
  flow.dataset.wired = '1'
  new ResizeObserver(() => draw(flow)).observe(flow)
  document.fonts?.ready.then(() => draw(flow))
}
wire(document.getElementById('flow'))
import './stream.ts'
import './intro-video.ts'

const reveal = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        entry.target.classList.add('in')
        reveal.unobserve(entry.target)
      }
  },
  { rootMargin: '0px 0px -10% 0px' },
)
document.querySelectorAll<HTMLElement>('.reveal').forEach((el, n) => {
  el.style.transitionDelay = (n % 4) * 70 + 'ms'
  reveal.observe(el)
})

// Hero connect box: the MCP link with one tap per AI. Claude and ChatGPT have no
// install links, so those copy the link and open the connector settings.
const connect = document.getElementById('heroConnect')
if (connect) {
  const url = location.origin + '/mcp'
  const config = btoa(JSON.stringify({ url }))
  const hint = document.getElementById('connectHint')!
  const copy = async (text: string, note?: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      /* clipboard denied: the hint still shows */
    }
    if (note) hint.innerHTML = note
  }
  const pick = (id: string, note: string) => {
    for (const to of connect.querySelectorAll('.to')) to.classList.toggle('on', to.id === id)
    hint.innerHTML = note
  }
  document.getElementById('heroUrl')!.textContent = url
  document.getElementById('heroCopy')!.onclick = async (event) => {
    await copy(url)
    const button = event.target as HTMLElement // the clicked Copy button
    button.textContent = 'Copied'
    setTimeout(() => {
      button.textContent = 'Copy'
    }, 1600)
  }
  // getElementById can't say these are links.
  ;(document.getElementById('toCursor') as HTMLAnchorElement).href =
    'cursor://anysphere.cursor-deeplink/mcp/install?' + new URLSearchParams({ name: 'callgeist', config })
  ;(document.getElementById('toVscode') as HTMLAnchorElement).href =
    'https://vscode.dev/redirect?url=' +
    encodeURIComponent(
      'vscode:mcp/install?' + encodeURIComponent(JSON.stringify({ name: 'callgeist', type: 'http', url })),
    )
  document.getElementById('toClaude')!.onclick = () => {
    copy(url)
    pick(
      'toClaude',
      '<b>Link copied.</b> In Claude: <b>Add custom connector</b>, paste it, click Connect. You create your account in the sign-in window.',
    )
  }
  document.getElementById('toChatgpt')!.onclick = () => {
    copy(url)
    pick(
      'toChatgpt',
      '<b>Link copied.</b> In ChatGPT: <b>+ Add custom MCP server</b>, paste it. You create your account in the sign-in window.',
    )
  }
  document.getElementById('toCursor')!.onclick = () =>
    pick('toCursor', 'Opens Cursor and adds Callgeist. Cursor then asks you to sign in or create an account.')
  document.getElementById('toVscode')!.onclick = () =>
    pick('toVscode', 'Opens VS Code and adds Callgeist. It then asks you to sign in or create an account.')
  document.getElementById('toCode')!.onclick = () => {
    const command = `claude mcp add --transport http callgeist ${url}`
    copy(
      command,
      `<b>Command copied.</b> Run <code>${command}</code>, then <code>/mcp</code> in Claude Code to sign in.`,
    )
    pick('toCode', hint.innerHTML)
  }
}

// Hero: "Your artifacts belong to you. Not to Claude." The vendor keeps changing.
const notTo = document.getElementById('vendor')
if (notTo) {
  const vendors = ['Claude', 'ChatGPT', 'Gemini', 'Copilot', 'any vendor']
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) notTo.textContent = 'any vendor.'
  else {
    let n = 0
    setInterval(() => {
      n = (n + 1) % vendors.length
      notTo.classList.add('out')
      setTimeout(() => {
        notTo.textContent = `${vendors[n]}.`
        notTo.classList.replace('out', 'in')
        void notTo.offsetWidth // start the slide-in from below
        notTo.classList.remove('in')
      }, 450)
    }, 2200)
  }
}
