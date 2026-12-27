// Account keys: `cg_<account>_<secret>`. An account can have several; each one can be
// revoked on its own. The account part names the user, the secret is checked against
// the hashes in cg_account_key (Bun.password, argon2id). The first letters of the secret
// are kept in the clear so Settings can tell keys apart.
import { sql, randomText } from '../db.ts'

const keyPattern = /^cg_([a-z0-9]{12})_([A-Za-z0-9_-]{43})$/
export const keyLimit = 20
const hintLength = 4

export const emailFor = (account: string) => account + '@accounts.callgeist.invalid'
export function parseKey(key: unknown) {
  const match = keyPattern.exec(String(key ?? '').trim())
  return match ? { account: match[1], secret: match[2] } : null
}
export function newAccountId() {
  return randomText(9)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '0')
    .slice(0, 12)
}
// What Settings shows for a key: the account part and the first letters of the secret.
export const keyLabel = (account: string, hint: string | null) => `cg_${account}_${hint ? hint + '…' : '…'}`

export interface KeyRow {
  id: string
  user_id: string
  hash: string
  hint: string | null
  legacy: number
  created_at: number
  last_used_at: number | null
}

// Keys from before this table were Better Auth email/password credentials (scrypt). They are
// moved here once; their first letters are filled in the next time someone logs in with them.
export async function migrateKeys() {
  await sql`
    INSERT INTO cg_account_key (id, user_id, hash, hint, legacy, created_at)
    SELECT 'key_' || id, userId, password, NULL, 1, CAST(strftime('%s', createdAt) AS INTEGER) * 1000
    FROM account WHERE providerId = 'credential' AND password IS NOT NULL`
  await sql`DELETE FROM account WHERE providerId = 'credential'`
}

// Make a new key for an account and store its hash. Returns the key: shown once, never stored.
export async function addKey(userId: string, account: string) {
  const secret = randomText(32)
  await sql`INSERT INTO cg_account_key (id, user_id, hash, hint, legacy, created_at)
    VALUES (${'key_' + randomText(12)}, ${userId}, ${await Bun.password.hash(secret)}, ${secret.slice(0, hintLength)}, 0, ${Date.now()})`
  return `cg_${account}_${secret}`
}

// The user a key belongs to, or null. `legacyVerify` checks a moved Better Auth hash.
export async function verifyKey(key: unknown, legacyVerify: (hash: string, secret: string) => Promise<boolean>) {
  const parsed = parseKey(key)
  if (!parsed) return null
  const [user] = await sql<{ id: string }[]>`SELECT id FROM "user" WHERE email = ${emailFor(parsed.account)}`
  if (!user) return null
  const hint = parsed.secret.slice(0, hintLength)
  // Only keys with the same first letters (or not known yet) need the slow hash check.
  const rows = await sql<KeyRow[]>`
    SELECT * FROM cg_account_key WHERE user_id = ${user.id} AND (hint = ${hint} OR hint IS NULL)`
  for (const row of rows) {
    const ok = row.legacy
      ? await legacyVerify(row.hash, parsed.secret)
      : await Bun.password.verify(parsed.secret, row.hash)
    if (!ok) continue
    if (row.legacy)
      await sql`UPDATE cg_account_key SET hash = ${await Bun.password.hash(parsed.secret)}, hint = ${hint}, legacy = 0 WHERE id = ${row.id}`
    await sql`UPDATE cg_account_key SET last_used_at = ${Date.now()} WHERE id = ${row.id}`
    return { userId: user.id, keyId: row.id }
  }
  return null
}

export const listKeys = (userId: string) =>
  sql<Pick<KeyRow, 'id' | 'hint' | 'created_at' | 'last_used_at'>[]>`
    SELECT id, hint, created_at, last_used_at FROM cg_account_key WHERE user_id = ${userId} ORDER BY created_at`

export async function loginCount(userId: string) {
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT (SELECT count(*) FROM cg_account_key WHERE user_id = ${userId}) + (SELECT count(*) FROM passkey WHERE userId = ${userId}) +
      (SELECT count(*) FROM account WHERE userId = ${userId} AND providerId != 'credential') AS n`
  return Number(n)
}
