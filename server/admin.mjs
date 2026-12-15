// The page for whoever runs this. Its own port, only served on the private network, and locked with its own passphrase.
// The key to it lives in the open tab, not in a cookie: other things run on the same host name.
import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { q, one, fail, isId } from './db.mjs';
import { closeAccount, ORIGIN } from './auth.mjs';
import { recheck, nudge } from './live.mjs';
import { door, setDoor, newInvite, DOORS } from './door.mjs';
import { readReport, heldPiece, eraseReport } from './reports.mjs';
const scrypt = promisify(crypto.scrypt), COST = { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, HOURS = 12;
const open = new Map(), wrong = new Map(); let line = Promise.resolve();          // wrong tries per address; one passphrase check at a time
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const locked = async (req) => { const t = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1], until = t && open.get(sha(t)); if (!until || until < Date.now()) throw fail(401, 'Locked.'); };
const letIn = () => { for (const [k, u] of open) if (u < Date.now()) open.delete(k); const t = crypto.randomBytes(32).toString('base64url'); open.set(sha(t), Date.now() + HOURS * 3600e3); return { token: t }; };
export async function startAdmin(origin, port) {
  const app = Fastify({ logger: { level: 'warn' }, disableRequestLogging: true, bodyLimit: 64 * 1024, trustProxy: 'loopback', requestTimeout: 60_000 }), host = new URL(origin).hostname;
  await app.register(rateLimit, { max: 1200, timeWindow: '1 minute' });
  app.addHook('onRequest', async (req) => { if (req.hostname.split(':')[0] !== host || (req.method !== 'GET' && req.headers.origin !== origin)) throw fail(403, 'Wrong address.'); });
  app.addHook('onSend', async (_q, r) => { r.header('cache-control', 'no-store'); r.header('x-content-type-options', 'nosniff'); });
  app.setErrorHandler((e, _q, r) => { const s = e.statusCode ?? 500; if (s >= 500) app.log.error({ msg: e.message, stack: e.stack }); r.code(s).send({ error: s >= 500 ? 'Something broke on our side.' : e.message }); });
  const stored = async () => (await one(`SELECT value FROM settings WHERE key='admin'`))?.value ?? null;
  app.get('/api/lock', async () => ({ fresh: !(await stored()) }));
  app.post('/api/lock/set', async (req) => {
    const p = String(req.body?.pass ?? ''); if (p.length < 12) throw fail(400, 'Use at least 12 characters.'); const s = crypto.randomBytes(16);
    const r = await q(`INSERT INTO settings(key,value) VALUES ('admin',$1) ON CONFLICT DO NOTHING`, [JSON.stringify({ s: s.toString('hex'), h: (await scrypt(p, s, 32, COST)).toString('hex') })]);
    if (!r.rowCount) throw fail(409, 'A passphrase is already set.'); return letIn();
  });
  app.post('/api/lock/open', async (req) => {
    const now = Date.now(); let w = wrong.get(req.ip); if (!w || now - w.at > 15 * 60e3) w = { n: 0, at: now }; if (w.n >= 8) throw fail(429, 'Too many wrong tries. Wait 15 minutes.'); w.n++; wrong.set(req.ip, w);
    const v = await stored(); if (!v) throw fail(409, 'Choose a passphrase first.');
    const turn = line.then(() => scrypt(String(req.body?.pass ?? '').slice(0, 1000), Buffer.from(v.s, 'hex'), 32, COST)); line = turn.catch(() => {});
    if (!crypto.timingSafeEqual(await turn, Buffer.from(v.h, 'hex'))) throw fail(401, 'That isn’t it.'); wrong.delete(req.ip); return letIn();
  });
  app.post('/api/lock/close', async (req) => { const t = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]; if (t) open.delete(sha(t)); return { ok: true }; });
  const guard = { preHandler: locked };
  app.get('/api/overview', guard, async () => {
    const n = await one(`SELECT (SELECT count(*)::int FROM users) people, (SELECT count(*)::int FROM users WHERE banned_at IS NOT NULL) banned, (SELECT count(*)::int FROM users WHERE created_at > now()-interval '7 days') fresh,
      (SELECT count(DISTINCT user_id)::int FROM devices WHERE last_seen > now()-interval '7 days') active, (SELECT coalesce(sum(used_bytes),0) FROM users) bytes, (SELECT count(*)::int FROM reports WHERE closed_at IS NULL) reports`);
    return { ...n, bytes: Number(n.bytes), site: ORIGIN, door: await door(), invites: (await q('SELECT code, left_ AS left, note, at FROM invites ORDER BY at DESC')).rows };
  });
  app.get('/api/reports', guard, async () => ({ reports: (await q(`SELECT r.id, r.about, r.by_ AS by, r.reason, r.closed_at, r.outcome, r.keep, r.at, u.banned_at, u.id IS NULL AS gone,
     (SELECT count(*)::int FROM reports x WHERE x.about=r.about) AS times FROM reports r LEFT JOIN users u ON u.handle=r.about ORDER BY (r.closed_at IS NULL) DESC, coalesce(r.closed_at, r.at) DESC LIMIT 300`)).rows }));
  const report = async (id) => { const r = isId(id) && await one('SELECT * FROM reports WHERE id=$1', [id]); if (!r) throw fail(404, 'That report is gone.'); return r; };
  app.get('/api/reports/:id', guard, async (req) => { await report(req.params.id); return readReport(req.params.id); });
  app.get('/api/reports/:id/files/:file/:n', guard, async (req, reply) => { const { id, file, n } = req.params; await report(id); if (!isId(file) || !/^\d{1,3}$/.test(n)) throw fail(400, 'bad file');
    const s = heldPiece(id, file, n); await new Promise((ok, no) => { s.once('open', ok); s.once('error', () => no(fail(404, 'That file is gone.'))); }); return reply.type('application/octet-stream').send(s); });
  app.post('/api/reports/:id/close', guard, async (req) => { await report(req.params.id); await q('UPDATE reports SET closed_at=coalesce(closed_at, now()), keep=$2, outcome=coalesce($3, outcome) WHERE id=$1', [req.params.id, req.body?.keep === true, typeof req.body?.outcome === 'string' ? req.body.outcome.slice(0, 200) : null]); return { ok: true }; });
  app.post('/api/reports/:id/erase', guard, async (req) => { await report(req.params.id); await eraseReport(req.params.id); return { ok: true }; });
  app.get('/api/people', guard, async (req) => ({ people: (await q(`SELECT u.handle, u.created_at, u.banned_at, u.used_bytes::float8 AS used, (SELECT max(last_seen) FROM devices d WHERE d.user_id=u.id) AS seen, (SELECT count(*)::int FROM reports r WHERE r.about=u.handle) AS reports
     FROM users u WHERE starts_with(u.handle, $1) ORDER BY u.created_at DESC LIMIT 100`, [String(req.query.q ?? '').toLowerCase()])).rows }));
  app.post('/api/people/:handle/:what', guard, async (req) => {
    const u = await one('SELECT id FROM users WHERE handle=$1', [req.params.handle]); if (!u) throw fail(404, 'Nobody has that username.'); const w = req.params.what;
    const near = (await q('SELECT other_id id FROM people WHERE user_id=$1 UNION SELECT user_id FROM people WHERE other_id=$1', [u.id])).rows.map((r) => r.id);
    if (w === 'ban') { await q('UPDATE users SET banned_at=coalesce(banned_at, now()) WHERE id=$1', [u.id]); recheck([u.id]); await q('DELETE FROM sessions WHERE user_id=$1', [u.id]); }
    else if (w === 'unban') await q('UPDATE users SET banned_at=NULL WHERE id=$1', [u.id]);
    else if (w === 'delete') await closeAccount(u.id); else throw fail(404, 'Not found.');
    nudge(near, { t: 'people' }); return { ok: true };
  });
  app.post('/api/door', guard, async (req) => { if (!DOORS.includes(req.body?.door)) throw fail(400, 'bad choice'); await setDoor(req.body.door); return { ok: true }; });
  app.post('/api/invites', guard, async (req) => { const n = Math.floor(Number(req.body?.uses)); if (!(n >= 1 && n <= 500)) throw fail(400, 'Between 1 and 500 people.'); return { code: await newInvite(n, String(req.body?.note ?? '').slice(0, 60)) }; });
  app.delete('/api/invites/:code', guard, async (req) => { await q('DELETE FROM invites WHERE code=$1', [req.params.code]); return { ok: true }; });
  await app.listen({ port, host: '127.0.0.1' }); return app;
}
