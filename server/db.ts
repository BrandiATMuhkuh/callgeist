// Storage: one SQLite file holds Better Auth's tables and Callgeist's own data.
// Callgeist's queries go through Bun.sql, which is async and also speaks Postgres
// and MySQL, so moving to a database server later is a change of URL, not of code.
//   CALLGEIST_DATA       folder for callgeist.sqlite and the secret (default ./data)
//   BETTER_AUTH_SECRET   optional; otherwise generated once into CALLGEIST_DATA
import { SQL } from 'bun'
import { Database } from 'bun:sqlite'
import { $ } from 'bun'

export const dataDir = process.env.CALLGEIST_DATA ?? './data'
await $`mkdir -p ${dataDir}`.quiet()

// Random secrets as base64url text (account keys, OAuth state, the local auth secret).
export const randomText = (bytes: number) =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64url')

// Local development: generate the auth secret once. In production, set BETTER_AUTH_SECRET.
const secretFile = Bun.file(`${dataDir}/secret`)
if (!process.env.BETTER_AUTH_SECRET) {
  if (!(await secretFile.exists())) {
    await Bun.write(secretFile, randomText(32))
    await $`chmod 600 ${secretFile.name}`.quiet()
  }
  process.env.BETTER_AUTH_SECRET = (await secretFile.text()).trim()
}

const sqliteFile = `${dataDir}/callgeist.sqlite`
// For the startup log: did the database already exist (e.g. on a mounted volume)?
export const storage = { file: sqliteFile, existing: await Bun.file(sqliteFile).exists() }

// Callgeist's own tables (async, Bun.sql) and Better Auth's (bun:sqlite), same file.
export const sql = new SQL({ adapter: 'sqlite', filename: sqliteFile, create: true })
export const authDatabase = new Database(sqliteFile, { create: true })
await sql`PRAGMA journal_mode = WAL`

for (const statement of [
  `CREATE TABLE IF NOT EXISTS cg_connection (
    user_id TEXT NOT NULL,
    prefix TEXT NOT NULL,
    url TEXT NOT NULL,
    oauth TEXT,            -- encrypted JSON: client registration, tokens, discovery
    tools TEXT NOT NULL DEFAULT '[]',
    instructions TEXT,
    error TEXT,
    protocol TEXT,         -- MCP version negotiated on the last connection
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, prefix)
  )`,
  `CREATE TABLE IF NOT EXISTS cg_pending_login (
    state TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    prefix TEXT NOT NULL,
    url TEXT NOT NULL,
    oauth TEXT NOT NULL,   -- encrypted JSON: client, PKCE verifier, discovery
    created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cg_account_key (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    hash TEXT NOT NULL,    -- Bun.password (argon2id) of the secret; legacy = 1: Better Auth scrypt
    hint TEXT,             -- first letters of the secret, to tell keys apart in Settings
    legacy INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    last_used_at BIGINT
  )`,
  `CREATE INDEX IF NOT EXISTS cg_account_key_user ON cg_account_key (user_id)`,
  `CREATE TABLE IF NOT EXISTS cg_app (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    definition TEXT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
  )`,
])
  await sql.unsafe(statement)
// Every account keeps at least one way to log in (key, passkey or outside login like Google).
// Checked by SQLite itself, so two removals at the same moment can't both pass, whichever path
// they take (Settings, Better Auth's passkey and unlink endpoints). An account being merged or
// deleted is listed in cg_leaving for that transaction and may lose all of them.
const logins = (user: string) => `(SELECT count(*) FROM cg_account_key WHERE user_id = ${user})
  + (SELECT count(*) FROM passkey WHERE userId = ${user})
  + (SELECT count(*) FROM account WHERE userId = ${user} AND providerId != 'credential')`
const keepLogin = (name: string, table: string, user: string, only = '') => `
  CREATE TRIGGER IF NOT EXISTS ${name} BEFORE DELETE ON ${table}
  WHEN ${only} ${logins(user)} <= 1 AND NOT EXISTS (SELECT 1 FROM cg_leaving WHERE user_id = ${user})
  BEGIN SELECT RAISE(ABORT, 'This is your last way to log in.'); END`
export async function keepLastLogin() {
  await sql.unsafe('CREATE TABLE IF NOT EXISTS cg_leaving (user_id TEXT PRIMARY KEY)')
  await sql.unsafe(keepLogin('cg_keep_login_key', 'cg_account_key', 'OLD.user_id'))
  await sql.unsafe(keepLogin('cg_keep_login_passkey', 'passkey', 'OLD.userId'))
  await sql.unsafe(keepLogin('cg_keep_login_account', 'account', 'OLD.userId', "OLD.providerId != 'credential' AND"))
}

// Added later: where the browser goes to sign in to a server the AI added (add_server).
await sql.unsafe('ALTER TABLE cg_pending_login ADD COLUMN redirect TEXT').catch(() => {})

// Downstream OAuth credentials are encrypted at rest (AES-256-GCM, Web Crypto) with a
// key derived from the auth secret. Stored as base64url "iv.tag.ciphertext".
// digest() is typed as Buffer<ArrayBufferLike>, but it is always a fresh, non-shared ArrayBuffer.
const key = await crypto.subtle.importKey(
  'raw',
  new Bun.CryptoHasher('sha256')
    .update('callgeist-downstream:' + process.env.BETTER_AUTH_SECRET)
    .digest() as Buffer<ArrayBuffer>,
  'AES-GCM',
  false,
  ['encrypt', 'decrypt'],
)
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url')
export async function seal(value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const out = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value))),
  )
  return [iv, out.subarray(-16), out.subarray(0, -16)].map(b64).join('.')
}
// T is the shape the caller sealed; JSON.parse gives it back untyped.
export async function open<T extends object>(sealed: string | null | undefined): Promise<Partial<T>> {
  if (!sealed) return {}
  const [iv, tag, data] = sealed.split('.').map((s) => Buffer.from(s, 'base64url'))
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, Buffer.concat([data, tag]))
  return JSON.parse(new TextDecoder().decode(plain))
}
