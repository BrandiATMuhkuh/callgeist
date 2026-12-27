// Phones: the page tabs (Connections, Apps, Settings, Docs) fold into a menu button, so the
// header keeps one row and "Add server" has room for its label. On wider screens the button
// is hidden by CSS (theme.css) and the tabs show as usual.
export function phoneMenu() {
  const header = document.querySelector<HTMLElement>('.header')
  const inner = header?.querySelector<HTMLElement>('.in')
  const nav = inner?.querySelector<HTMLElement>('.nav')
  if (!header || !inner || !nav || inner.querySelector('.menu-btn')) return
  const button = document.createElement('button')
  button.className = 'btn ghost sm menu-btn'
  button.setAttribute('aria-label', 'Menu')
  button.setAttribute('aria-expanded', 'false')
  button.innerHTML =
    '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'
  inner.append(button)
  const setOpen = (open: boolean) => {
    header.classList.toggle('menu-open', open)
    button.setAttribute('aria-expanded', String(open))
  }
  button.onclick = (event) => {
    event.stopPropagation()
    setOpen(!header.classList.contains('menu-open'))
  }
  nav.addEventListener('click', () => setOpen(false))
  document.addEventListener('click', (event) => {
    if (!header.contains(event.target as Node)) setOpen(false)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false)
  })
}
