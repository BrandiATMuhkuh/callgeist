// Links to /server-icon/<host> that work without a session (the Servers app in an AI host has
// no Callgeist cookie). Signed, so only someone shown the link by Callgeist (who connected that
// host) can use it, and nobody can probe which hosts other users connected.
const key = new TextEncoder().encode('callgeist-icon:' + process.env.BETTER_AUTH_SECRET)

export const iconSignature = (host: string) =>
  new Bun.CryptoHasher('sha256', key).update(host).digest('base64url').slice(0, 22)

export const iconLink = (base: string, url: string) => {
  const host = new URL(url).hostname
  return `${base}/server-icon/${encodeURIComponent(host)}?s=${iconSignature(host)}`
}
