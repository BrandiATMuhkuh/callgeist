// The Apps page: a card for each app the user's AI made.
import { appIcon, listApps, sourcesLine } from './app-summary.ts'
import { $, el } from '../shared/dom.ts'
import { errorText } from './ui.ts'
import { loadDiscovery } from './state.ts'

export async function showApps() {
  const grid = $('#appGrid')
  $('#appsError').textContent = ''
  try {
    const apps = await listApps()
    await loadDiscovery().catch(() => undefined) // for server apps' logos
    grid.replaceChildren()
    $('#noApps').hidden = apps.length > 0
    for (const app of apps) {
      const card = el(grid, 'a', '', 'card app-card')
      card.href = '/apps/' + encodeURIComponent(app.id)
      appIcon(card, app, 'icon')
      el(card, 'h3', app.title)
      sourcesLine(el(card, 'p', '', 'uses app-sources'), app)
    }
  } catch (e) {
    $('#appsError').textContent = errorText(e)
  }
}
