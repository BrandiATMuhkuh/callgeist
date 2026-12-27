// The landing page's main picture: you ask your AI for an app, data streams from your MCP
// servers through Callgeist, and the app builds itself piece by piece. Then the same app
// opens in another AI. Three example apps take turns. Reduced motion: one finished app.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const ns = 'http://www.w3.org/2000/svg'
const stage = document.getElementById('stream')! // on the landing page; the code below expects it, as before
const colors = {
  stripe: '#635bff',
  xero: '#13b5ea',
  linear: '#5e6ad2',
  sentry: '#e1567c',
  slack: '#4a154b',
  notion: '#2f2f2f',
}
const names = { stripe: 'Stripe', xero: 'Xero', linear: 'Linear', sentry: 'Sentry', slack: 'Slack', notion: 'Notion' }
type Src = keyof typeof colors
interface Piece {
  from: Src[]
  html?: string
  add?: string
  row?: string
}
interface App {
  title: string
  ask: string
  pieces: Piece[]
}
const tag = (src: Src) => `<span class="tag" style="background:${colors[src]}">${names[src]}</span>`

// Each app: what you ask, and the pieces that arrive (from which servers).
const apps: App[] = [
  {
    title: 'Revenue dashboard',
    ask: 'Build me a revenue dashboard with Stripe and Xero, and flag anything Sentry says is broken.',
    pieces: [
      {
        from: ['stripe'],
        html: `<div class="kpis"><div class="kpi"><span>MRR</span><b>$48.2k</b><small>${tag('stripe')}</small></div>`,
      },
      {
        from: ['xero'],
        add: `<div class="kpi"><span>Overdue invoices</span><b>$6.9k</b><small>${tag('xero')}</small></div>`,
      },
      {
        from: ['sentry'],
        add: `<div class="kpi"><span>Checkout errors</span><b style="color:#b42318">14</b><small>${tag('sentry')}</small></div></div>`,
      },
      {
        from: ['stripe', 'xero'],
        html: `<div class="chart"><div class="head"><span>Revenue by month</span><span>${tag('stripe')} ${tag('xero')}</span></div><div class="bars">${[
          38, 46, 41, 55, 62, 58, 71, 76, 69, 84, 88, 96,
        ]
          .map(
            (h, i) =>
              `<i data-h="${h}" class="${i % 2 ? 'alt' : ''}" style="background:${i % 2 ? colors.xero : colors.stripe}"></i>`,
          )
          .join('')}</div></div>`,
      },
    ],
  },
  {
    title: 'Late payers',
    ask: 'Which customers pay late, and do they have open issues with us?',
    pieces: [
      {
        from: ['xero'],
        html: `<div class="rows"><div class="r"><span>Customer</span><span>Overdue ${tag('xero')}</span><span>Open issues ${tag('linear')}</span></div>`,
      },
      ...[
        ['Northwind', '$2,400 · 41 days', '3 · "Export fails"'],
        ['Acme Corp', '$1,150 · 18 days', '1 · "SSO login"'],
        ['Globex', '$3,380 · 33 days', '5 · "Slow reports"'],
      ].map(([name, due, issues]): Piece => ({
        from: ['xero', 'linear'],
        row: `<div class="r"><b>${name}</b><span class="late">${due}</span><span>${issues}</span></div>`,
      })),
      {
        from: ['stripe'],
        html: `<div class="kpis"><div class="kpi"><span>At risk this quarter</span><b>$6.9k</b><small>${tag('xero')}</small></div><div class="kpi"><span>Their MRR</span><b>$11.4k</b><small>${tag('stripe')}</small></div><div class="kpi"><span>Issues to fix first</span><b>9</b><small>${tag('linear')}</small></div></div>`,
      },
    ],
  },
  {
    title: 'Launch room',
    ask: 'Make a launch room: Linear progress, the Notion plan, and what the team says in Slack.',
    pieces: [
      {
        from: ['linear'],
        html: `<div class="chart"><div class="head"><span>v2 launch</span><span>${tag('linear')}</span></div>${[
          ['Billing', 92, '#2f8a5b'],
          ['Onboarding', 64, colors.linear],
          ['Docs', 38, '#c15f3c'],
        ]
          .map(
            ([n, w, c]) =>
              `<div style="font-size:12.5px">${n}<div class="meter"><i data-w="${w}" style="background:${c}"></i></div></div>`,
          )
          .join('')}</div>`,
      },
      {
        from: ['notion'],
        html: `<div class="rows"><div class="r" style="grid-template-columns:1fr auto"><span>Launch plan</span><span>${tag('notion')}</span></div><div class="r" style="grid-template-columns:1fr auto"><b>Press embargo lifts</b><span>Thu 9:00</span></div><div class="r" style="grid-template-columns:1fr auto"><b>Pricing page live</b><span>Thu 9:30</span></div></div>`,
      },
      {
        from: ['slack'],
        html: `<div class="rows"><div class="r" style="grid-template-columns:auto 1fr"><span>${tag('slack')}</span><span>#launch · <b>Maya:</b> billing is green, onboarding QA tonight</span></div></div>`,
      },
    ],
  },
]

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
