// The landing stream's three example apps: what you ask, and the pieces that arrive from which servers.
export const colors = {
  stripe: '#635bff',
  xero: '#13b5ea',
  linear: '#5e6ad2',
  sentry: '#e1567c',
  slack: '#4a154b',
  notion: '#2f2f2f',
}
const names = { stripe: 'Stripe', xero: 'Xero', linear: 'Linear', sentry: 'Sentry', slack: 'Slack', notion: 'Notion' }
export type Src = keyof typeof colors
export interface Piece {
  from: Src[]
  html?: string
  add?: string
  row?: string
}
export interface App {
  title: string
  ask: string
  pieces: Piece[]
}
const tag = (src: Src) => `<span class="tag" style="background:${colors[src]}">${names[src]}</span>`

// Each app: what you ask, and the pieces that arrive (from which servers).
export const apps: App[] = [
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
