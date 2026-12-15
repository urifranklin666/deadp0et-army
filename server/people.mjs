// Who you know. Nothing can be sent to anyone until they have accepted.
import { q, one, tx, fail, b64 } from './db.mjs';
import { signedIn } from './auth.mjs';
import { nudge } from './live.mjs';
const find = async (h) => one('SELECT id, handle FROM users WHERE handle=$1 AND banned_at IS NULL', [String(h ?? '').toLowerCase()]);
export const areFriends = async (c, a, b) => (await c.query(`SELECT 1 FROM people x JOIN people y ON y.user_id=x.other_id AND y.other_id=x.user_id
   WHERE x.user_id=$1 AND x.other_id=$2 AND x.state='friends' AND y.state='friends'`, [a, b])).rowCount > 0;
export async function peopleRoutes(app) {
  app.get('/api/people', { preHandler: signedIn }, async (req) => {
    const { rows } = await q(`
      SELECT u.handle, u.account_pub, x.state AS mine, y.state AS theirs
        FROM users u LEFT JOIN people x ON x.user_id=$1 AND x.other_id=u.id LEFT JOIN people y ON y.user_id=u.id AND y.other_id=$1
       WHERE (x.user_id IS NOT NULL OR y.user_id IS NOT NULL) AND u.banned_at IS NULL ORDER BY u.handle`, [req.me.id]);
    const pick = (f) => rows.filter(f).map((r) => ({ handle: r.handle, pub: b64(r.account_pub) }));
    return {
      friends: pick((r) => r.mine === 'friends' && r.theirs !== null),     // being blocked is not announced
      asking: pick((r) => r.theirs === 'asked' && r.mine === null),
      asked: pick((r) => r.mine === 'asked'),
      blocked: pick((r) => r.mine === 'blocked'),
    };
  });
  /** The account key the server holds for a name: how an app checks the device badges of people in a group it doesn't know. */
  app.get('/api/people/key/:handle', { preHandler: signedIn }, async (req) => { const u = await one('SELECT account_pub FROM users WHERE handle=$1', [String(req.params.handle).toLowerCase()]); if (!u) throw fail(404, 'Nobody has that username.'); return { pub: b64(u.account_pub) }; });
  app.post('/api/people/ask', { preHandler: signedIn, config: { rateLimit: { max: Number(process.env.AUTH_LIMIT) || 20, timeWindow: '10 minutes' } } }, async (req) => {
    const o = await find(req.body?.handle);
    if (!o) throw fail(404, 'Nobody has that username.');
    if (o.id === req.me.id) throw fail(400, 'That’s you.');
    const state = await tx(async (c) => {
      const theirs = (await c.query('SELECT state FROM people WHERE user_id=$1 AND other_id=$2 FOR UPDATE', [o.id, req.me.id])).rows[0]?.state;
      if (theirs === 'asked' || theirs === 'friends') {          // they already said yes, perhaps before a block was lifted
        await c.query(`UPDATE people SET state='friends', at=now() WHERE user_id=$1 AND other_id=$2`, [o.id, req.me.id]);
        await c.query(`INSERT INTO people(user_id,other_id,state) VALUES ($1,$2,'friends') ON CONFLICT (user_id,other_id) DO UPDATE SET state='friends'`, [req.me.id, o.id]);
        return 'friends';
      }
      const r = await c.query(`INSERT INTO people(user_id,other_id,state) VALUES ($1,$2,'asked')
         ON CONFLICT (user_id,other_id) DO UPDATE SET state=CASE WHEN people.state='blocked' THEN 'asked' ELSE people.state END RETURNING state`, [req.me.id, o.id]);
      return r.rows[0].state;
    });
    nudge([o.id, req.me.id], { t: 'people' });
    return { state };
  });
  app.post('/api/people/:handle/:what', { preHandler: signedIn }, async (req) => {
    const o = await find(req.params.handle); if (!o) throw fail(404, 'Nobody has that username.');
    const me = req.me.id, w = req.params.what;
    if (w === 'accept') {
      await tx(async (c) => {
        const r = await c.query(`UPDATE people SET state='friends', at=now() WHERE user_id=$1 AND other_id=$2 AND state IN ('asked','friends')`, [o.id, me]);
        if (!r.rowCount) throw fail(409, 'They took the request back.');
        await c.query(`INSERT INTO people(user_id,other_id,state) VALUES ($1,$2,'friends') ON CONFLICT (user_id,other_id) DO UPDATE SET state='friends'`, [me, o.id]);
      });
    } else if (w === 'decline' || w === 'remove') {
      await q(`DELETE FROM people WHERE ((user_id=$1 AND other_id=$2) OR (user_id=$2 AND other_id=$1)) AND state<>'blocked'`, [me, o.id]);
    } else if (w === 'block') {
      await q(`INSERT INTO people(user_id,other_id,state) VALUES ($1,$2,'blocked') ON CONFLICT (user_id,other_id) DO UPDATE SET state='blocked'`, [me, o.id]);
    } else if (w === 'unblock') {
      await q(`DELETE FROM people WHERE user_id=$1 AND other_id=$2 AND state='blocked'`, [me, o.id]);
    } else throw fail(404, 'Not found.');
    nudge([o.id, me], { t: 'people' });
    return { ok: true };
  });
}
