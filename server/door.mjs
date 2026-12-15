// Who may join: anyone, people with an invite, or nobody for now.
import crypto from 'node:crypto';
import { q, one, fail } from './db.mjs';
export const DOORS = ['open', 'invite', 'closed'];
export const door = async () => (await one(`SELECT value FROM settings WHERE key='door'`))?.value ?? 'open';
export const setDoor = (v) => q(`INSERT INTO settings(key,value) VALUES ('door',$1) ON CONFLICT (key) DO UPDATE SET value=$1`, [JSON.stringify(v)]);
const tidy = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Inside the sign-up transaction, so a code is only used up by someone who really got in. */
export async function admit(c, invite) {
  const d = (await c.query(`SELECT value FROM settings WHERE key='door'`)).rows[0]?.value ?? 'open';
  if (d === 'open') return; if (d === 'closed') throw fail(403, 'deadp0et isn’t taking new people right now.');
  const r = await c.query('UPDATE invites SET left_=left_-1 WHERE code=$1 AND left_>0', [tidy(invite)]);
  if (!r.rowCount) throw fail(403, invite ? 'That invite doesn’t work, or it’s been used up.' : 'You need an invite to join right now.');
}
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
export async function newInvite(uses, note) { const code = Array.from({ length: 12 }, () => ABC[crypto.randomInt(ABC.length)]).join(''); await q('INSERT INTO invites(code,left_,note) VALUES ($1,$2,$3)', [code, uses, note]); return code; }
