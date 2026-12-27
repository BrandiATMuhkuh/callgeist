// The bare domain's own tiny service on Railway: every request to callgeist.com goes to
// https://www.callgeist.com, same path and query. It exists because Railway's plan allows one
// custom domain per service, and the bare domain can't simply point at the main one.
// Deployed on its own: railway up redirect --service redirect
const target = process.env.REDIRECT_TO ?? 'https://www.callgeist.com'

Bun.serve({
  port: Number(process.env.PORT ?? 8080),
  fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === '/healthz') return new Response('ok')
    return new Response(null, {
      status: 301,
      headers: { location: target + url.pathname + url.search, 'cache-control': 'public, max-age=86400' },
    })
  },
})
console.log('Redirecting to ' + target)
