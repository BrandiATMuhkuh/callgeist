// OAuth consent: an AI client asks to use this account through /mcp.
// Every selector used here is in consent.html.
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!
const query = location.search.slice(1)
const response = await fetch('/consent/info?' + query)
if (response.status === 401) location.replace('/login?' + query)
const { name, site }: { name: string; site: string | null } = await response.json()
$('#name').textContent = name
// The name is the client's own choice; the site is where it really is.
$('#site').textContent = site ? 'from ' + site : 'from an unknown site'
$('#initial').textContent = name.charAt(0).toUpperCase()
$('#view').hidden = false

async function decide(accept: boolean) {
  $('#error').textContent = ''
  try {
    const res = await fetch('/api/auth/oauth2/consent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accept, oauth_query: query }),
    })
    const data = await res.json()
    if (!res.ok) throw Error(data.message ?? 'Something went wrong.')
    location.href = data.url
  } catch (e) {
    $('#error').textContent = e instanceof Error ? e.message : String(e)
  }
}
$('#allow').onclick = () => decide(true)
$('#deny').onclick = () => decide(false)
