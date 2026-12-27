// Callgeist on Railway, as code (Railway IaC; replaces railway.json, which Railway stops
// reading on 2027-01-01). Variables stay in Railway (managed: false), so no secrets here.
// Preview with `railway config plan`, apply with `railway config apply`.
import { defineRailway, project, service, volume } from 'railway/iac'

export default defineRailway(() => {
  const serverVolume6AV8 = volume('server-volume-6AV8', {
    alerts: { usage: { '100': {}, '80': {}, '95': {} } },
    allowOnlineResize: true,
    region: 'europe-west4-drams3a',
    sizeMB: 500,
  })
  const server = service('server', {
    build: { buildEnvironment: 'V3', builder: 'RAILPACK' },
    // The server checks its own pages at start; /healthz answers 200 only when they all work.
    healthcheck: '/healthz',
    healthcheckTimeout: 60,
    replicas: { 'europe-west4-drams3a': 1 },
    domains: [{ domain: 'www.callgeist.com', port: 4400 }],
    volumeMounts: { '/data': serverVolume6AV8 },
  })

  // callgeist.com only redirects to www (redirect/server.ts). A service of its own because the
  // plan allows one custom domain per service. Deploy: railway up redirect --path-as-root --service redirect
  const redirect = service('redirect', {
    build: { buildEnvironment: 'V3', builder: 'RAILPACK' },
    healthcheck: '/healthz',
    replicas: { 'europe-west4-drams3a': 1 },
    domains: [{ domain: 'callgeist.com', port: 8080 }],
  })

  return project('callgeist', {
    variables: { managed: false },
    resources: [server, redirect, serverVolume6AV8],
  })
})
