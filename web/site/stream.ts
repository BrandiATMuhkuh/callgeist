// The landing page's main picture: you ask your AI for an app, data streams from your MCP
// servers through Callgeist, and the app builds itself piece by piece. Then the same app
// opens in another AI. Three example apps take turns. Reduced motion: one finished app.
import { apps, colors, type App, type Piece } from './stream-apps.ts'
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const ns = 'http://www.w3.org/2000/svg'
const stage = document.getElementById('stream')! // on the landing page; the code below expects it, as before

const $ = <T extends Element = HTMLElement>(sel: string) => stage.querySelector(sel) as T
const svg = $<SVGSVGElement>('svg.wires'),
  body = $('#streamApp'),
  ask = $('#streamAsk'),
  title = $('#streamTitle')
const chips = Object.fromEntries(
  [...stage.querySelectorAll<HTMLElement>('[data-src]')].map((chip) => [chip.dataset.src!, chip]),
)
const ais = [...stage.querySelectorAll('.ai')]
let paths: Record<string, SVGPathElement> = {},
  toApp: SVGPathElement | undefined

// Wires: every server to the hub, and the hub to the app window.
function draw() {
  if (stage.offsetParent === null) return
  const box = stage.getBoundingClientRect()
  const rel = (r: DOMRect) => ({
    l: r.left - box.left,
    r: r.right - box.left,
    t: r.top - box.top,
    b: r.bottom - box.top,
    cx: r.left + r.width / 2 - box.left,
    cy: r.top + r.height / 2 - box.top,
  })
  const hub = rel($('.hub').getBoundingClientRect()),
    app = rel($('.appwin').getBoundingClientRect())
  const stacked = getComputedStyle(stage).gridTemplateColumns.split(' ').length === 1
  svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`)
  svg.replaceChildren()
  const line = (d: string) => {
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', d)
    path.setAttribute('class', 'wire')
    svg.append(path)
    return path
  }
  paths = {}
  for (const [src, chip] of Object.entries(chips)) {
    const c = rel(chip.getBoundingClientRect())
    paths[src] = line(
      stacked
        ? `M${c.cx},${c.b} C${c.cx},${(c.b + hub.t) / 2} ${hub.cx},${(c.b + hub.t) / 2} ${hub.cx},${hub.t}`
        : `M${c.r},${c.cy} C${(c.r + hub.l) / 2},${c.cy} ${(c.r + hub.l) / 2},${hub.cy} ${hub.l},${hub.cy}`,
    )
  }
  toApp = line(
    stacked
      ? `M${hub.cx},${hub.b} L${hub.cx},${app.t}`
      : `M${hub.r},${hub.cy} C${(hub.r + app.l) / 2},${hub.cy} ${(hub.r + app.l) / 2},${app.t + 140} ${app.l},${app.t + 140}`,
  )
}

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
// A dot travels along a wire (server -> hub, then hub -> app), in the server's colour.
function travel(path: SVGPathElement | undefined, color: string, ms: number) {
  if (!path) return wait(0)
  const dot = document.createElementNS(ns, 'circle')
  dot.setAttribute('r', '3.5')
  dot.setAttribute('fill', color)
  svg.append(dot)
  const length = path.getTotalLength(),
    start = performance.now()
  return new Promise<void>((done) => {
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms),
        e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
      const p = path.getPointAtLength(e * length)
      dot.setAttribute('cx', String(p.x))
      dot.setAttribute('cy', String(p.y))
      if (t < 1) requestAnimationFrame(step)
      else {
        dot.remove()
        done()
      }
    }
    requestAnimationFrame(step)
  })
}

async function type(text: string) {
  ask.textContent = ''
  for (let i = 0; i <= text.length; i += 2) {
    ask.textContent = text.slice(0, i)
    await wait(22)
  }
  ask.textContent = text
}

// Put a piece into the app and let it settle in (bars grow, meters fill).
function place(piece: Piece) {
  let el: Element
  if (piece.html) {
    body.insertAdjacentHTML('beforeend', piece.html)
    el = body.lastElementChild!
  } else if (piece.add) {
    const holder = body.lastElementChild!
    holder.insertAdjacentHTML('beforeend', piece.add)
    el = holder.lastElementChild!
  } else {
    const rows = body.lastElementChild!
    rows.insertAdjacentHTML('beforeend', piece.row!)
    el = rows.lastElementChild!
  }
  for (const node of [el, ...el.querySelectorAll('.kpi')]) node.classList.add('piece')
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      for (const node of [el, ...el.querySelectorAll('.piece')]) node.classList.add('in')
      for (const bar of el.querySelectorAll<HTMLElement>('[data-h]')) bar.style.height = bar.dataset.h + '%'
      for (const meter of el.querySelectorAll<HTMLElement>('[data-w]')) meter.style.width = meter.dataset.w + '%'
    }),
  )
}

function showAi(n: number) {
  ais.forEach((ai, i) => ai.classList.toggle('on', i === n))
}
function light(sources: string[]) {
  for (const [src, chip] of Object.entries(chips)) chip.classList.toggle('on', sources.includes(src))
  for (const [src, path] of Object.entries(paths)) path.classList.toggle('on', sources.includes(src))
  toApp?.classList.toggle('on', sources.length > 0)
}

function finished(app: App) {
  body.replaceChildren()
  ask.textContent = app.ask
  title.textContent = app.title
  for (const piece of app.pieces) place(piece)
  light(Object.keys(chips))
  showAi(0)
}

async function run() {
  let ai = 0
  for (let n = 0; ; n = (n + 1) % apps.length) {
    const app = apps[n]
    body.replaceChildren()
    light([])
    showAi(ai)
    title.textContent = 'Building…'
    await type(app.ask)
    await wait(400)
    // A shimmering slot shows where the next piece will land.
    const pending = document.createElement('div')
    pending.className = 'pending'
    body.append(pending)
    for (const piece of app.pieces) {
      light(piece.from)
      await Promise.all(piece.from.map((src, i) => wait(i * 160).then(() => travel(paths[src], colors[src], 700))))
      await travel(toApp, '#c15f3c', 520)
      pending.remove()
      place(piece)
      body.append(pending)
      await wait(260)
    }
    pending.remove()
    light([])
    title.textContent = app.title
    await wait(1300)
    // The same app, opened in the next AIs: it lives in Callgeist, not in one chat.
    for (let k = 0; k < 2; k++) {
      ai = (ai + 1) % ais.length
      showAi(ai)
      title.textContent = `${app.title} · same app, now in ${ais[ai].textContent!.trim()}`
      await wait(1400)
    }
    await wait(600)
    body.style.transition = 'opacity .35s'
    body.style.opacity = '0'
    await wait(380)
    body.style.opacity = ''
  }
}

if (stage) {
  new ResizeObserver(draw).observe(stage)
  document.fonts?.ready.then(draw)
  draw()
  if (calm) finished(apps[0])
  else {
    // Start when the picture is on screen.
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      seen.disconnect()
      run()
    })
    seen.observe(stage)
  }
}
