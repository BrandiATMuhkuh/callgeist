// Ending an account: merging it into another one, or deleting it.
import { auth } from '../auth/auth.ts'
import { verifyKey } from '../auth/keys.ts'
import { sql } from '../db.ts'
import { accountRoute } from '../http/guards.ts'
import { json, routes } from '../http/respond.ts'

export const accountCloseRoutes = routes({
  // Merge another account into this one (proved with one of its keys): its servers, apps and
  // passkeys move here, then it is deleted. Its keys and its AI access end with it.
  '/account/merge': {
    POST: accountRoute(async ({ key }, user) => {
      const ctx = await auth.$context
      const found = await verifyKey(key, (hash, password) => ctx.password.verify({ hash, password }))
      if (!found) return json({ error: 'That key does not open a Callgeist account.' }, 400)
      const other = found.userId
      if (other === user.id) return json({ error: 'That is a key of this account. Use a key of the other one.' }, 400)
      const renamed: string[] = []
      const moved = await sql.begin(async (tx) => {
        const taken = new Set(
          (await tx<{ prefix: string }[]>`SELECT prefix FROM cg_connection WHERE user_id = ${user.id}`).map(
            (r) => r.prefix,
          ),
        )
        const servers = await tx<{ prefix: string }[]>`SELECT prefix FROM cg_connection WHERE user_id = ${other}`
        for (const { prefix } of servers) {
          let name = prefix
          for (let n = 2; taken.has(name); n++) name = `${prefix}-${n}`
          if (name !== prefix) renamed.push(`${prefix} → ${name}`)
          taken.add(name)
          await tx`UPDATE cg_connection SET user_id = ${user.id}, prefix = ${name} WHERE user_id = ${other} AND prefix = ${prefix}`
        }
        const [{ apps }] = await tx<{ apps: number }[]>`SELECT count(*) AS apps FROM cg_app WHERE user_id = ${other}`
        await tx`UPDATE cg_app SET user_id = ${user.id} WHERE user_id = ${other}`
        const [{ passkeys }] = await tx<
          { passkeys: number }[]
        >`SELECT count(*) AS passkeys FROM passkey WHERE userId = ${other}`
        await tx`UPDATE passkey SET userId = ${user.id} WHERE userId = ${other}`
        // Its Google login comes along, unless this account already has one.
        await tx`UPDATE account SET userId = ${user.id} WHERE userId = ${other} AND providerId != 'credential'
        AND providerId NOT IN (SELECT providerId FROM account WHERE userId = ${user.id})`
        await tx`INSERT OR IGNORE INTO cg_leaving (user_id) VALUES (${other})` // may lose its last login
        for (const table of ['cg_pending_login', 'cg_account_key'])
          await tx.unsafe(`DELETE FROM ${table} WHERE user_id = ?`, [other])
        for (const table of ['oauthConsent', 'oauthRefreshToken', 'oauthAccessToken', 'session', 'account'])
          await tx.unsafe(`DELETE FROM "${table}" WHERE userId = ?`, [other])
        await tx`DELETE FROM "user" WHERE id = ${other}`
        await tx`DELETE FROM cg_leaving WHERE user_id = ${other}`
        return { servers: servers.length, apps: Number(apps), passkeys: Number(passkeys) }
      })
      return json({ ...moved, renamed })
    }),
  },
  '/account/delete': {
    POST: accountRoute(async ({ account }, user) => {
      if (String(account ?? '').trim() !== user.email.split('@')[0])
        return json({ error: 'That is not your account ID.' }, 400)
      // All or nothing; listed in cg_leaving so its last login may go too.
      await sql.begin(async (tx) => {
        await tx`INSERT OR IGNORE INTO cg_leaving (user_id) VALUES (${user.id})`
        for (const table of ['cg_connection', 'cg_pending_login', 'cg_app', 'cg_account_key'])
          await tx.unsafe(`DELETE FROM ${table} WHERE user_id = ?`, [user.id])
        for (const table of ['oauthConsent', 'oauthRefreshToken', 'oauthAccessToken', 'session', 'account', 'passkey'])
          await tx.unsafe(`DELETE FROM "${table}" WHERE userId = ?`, [user.id])
        await tx`DELETE FROM "user" WHERE id = ${user.id}`
        await tx`DELETE FROM cg_leaving WHERE user_id = ${user.id}`
      })
      return json({})
    }),
  },
})
