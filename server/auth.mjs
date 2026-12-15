// Accounts. The device turns the password into two halves: one proves who you are (sent here, stored only as a
// slow hash), the other unlocks the account key (never sent). See core/account.js.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { q, one, tx, fail, b64, bytes, isUuid } from './db.mjs';
import { nudge, recheck, nudgeChat } from './live.mjs';
import { deleteFilesOf, dropChatFiles } from './files.mjs';
import { door, admit } from './door.mjs';
const scrypt = promisify(crypto.scrypt);
// The addresses the app is served from, comma-separated; the first is the main one (the public site, once it's live).
const ORIGINS = (process.env.ORIGIN || 'http://localhost:5173').split(',').map((o) => o.trim()).filter(Boolean);
export const ORIGIN = ORIGINS[0];
export const fromUs = (o) => ORIGINS.includes(o);
const SECRET = process.env.SERVER_SECRET;
if (!SECRET) throw new Error('SERVER_SECRET is not set');
export const COOKIE = '__Host-deadp0et';
const DAYS = 60;
const cookieFor = { path: '/', secure: true, httpOnly: true, sameSite: 'strict', maxAge: DAYS * 86400 };
const PUZZLE_BITS = Number(process.env.PUZZLE_BITS ?? 15);
const sha = (b) => crypto.createHash('sha256').update(b).digest();
const mac = (...parts) => crypto.createHmac('sha256', SECRET).update(parts.join('\0')).digest();
const COST = { N: 16384, r: 8, p: 1 };
const slow = async (key) => { const s = crypto.randomBytes(16); return `${b64(s)}.${b64(await scrypt(key, s, 32, COST))}`; };
const check = async (key, stored) => {
  const [s, h] = (stored ?? `${b64(mac('nobody'))}.${b64(Buffer.alloc(32))}`).split('.').map((x) => Buffer.from(x, 'base64'));
  return crypto.timingSafeEqual(await scrypt(key, s, 32, COST), h) && !!stored;
};
const handleOf = (s) => { const h = String(s ?? '').trim().toLowerCase(); if (!/^[a-z0-9_]{3,24}$/.test(h)) throw fail(400, 'Usernames are 3 to 24 letters, numbers or underscores.'); return h; };

export async function whoIs(token) {
  if (!token) return null;
  return one(`SELECT u.id, u.handle, s.device_id, s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id
               WHERE s.token_hash=$1 AND s.expires_at > now() AND u.banned_at IS NULL`, [sha(token)]);
}
export async function signedIn(req) { req.me ??= await whoIs(req.cookies[COOKIE]); if (!req.me) throw fail(401, 'Signed out.'); }
export async function withDevice(req) { await signedIn(req); if (!req.me.device_id) throw fail(409, 'This device is not set up yet.'); }

async function startSession(reply, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await q(`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2, now() + $3 * interval '1 day')`, [sha(token), userId, DAYS]);
  reply.setCookie(COOKIE, token, cookieFor);
}
// Sign-up puzzle: find a number whose hash starts with enough zero bits. Stateless, expires, and works once.
const spent = new Map();
const puzzleOk = (p, n) => {
  const [at, rnd, sig] = String(p ?? '').split('.');
  if (!sig || sig !== mac('puzzle', at, rnd).toString('hex').slice(0, 32)) return false;
  if (Date.now() - Number(at) > 15 * 60e3 || spent.has(p)) return false;
  const h = sha(`${p}:${n}`); let z = 0;
  for (const byte of h) { if (byte) { z += Math.clz32(byte) - 24; break; } z += 8; }
  if (z < PUZZLE_BITS) return false;
  spent.set(p, Date.now()); for (const [k, t] of spent) if (Date.now() - t > 15 * 60e3) spent.delete(k);
  return true;
};
// Wrong guesses per account, in memory only, on top of the per-address limits.
// Keyed by name and address together, so a stranger can't lock someone else out; a slot is taken before the slow check, so a burst can't all slip through.
const misses = new Map();
const attempt = (key) => { const now = Date.now(); let m = misses.get(key); if (!m || now - m.at > 15 * 60e3) m = { n: 0, at: now }; if (m.n >= 10) return false; m.n++; misses.set(key, m);
  if (misses.size > 100000) for (const [k, v] of misses) if (now - v.at > 15 * 60e3) misses.delete(k); return true; };
const limit = (max, timeWindow = '1 minute') => ({ config: { rateLimit: { max: Number(process.env.AUTH_LIMIT) || max, timeWindow } } });

export async function authRoutes(app) {
  app.get('/api/auth/puzzle', limit(20), async () => {
    const at = String(Date.now()), rnd = crypto.randomBytes(12).toString('hex');
    return { puzzle: `${at}.${rnd}.${mac('puzzle', at, rnd).toString('hex').slice(0, 32)}`, bits: PUZZLE_BITS };
  });
  app.post('/api/auth/salt', limit(20), async (req) => {           // a made-up but steady answer for names nobody has
    const h = handleOf(req.body?.handle);
    const u = await one('SELECT salt FROM users WHERE handle=$1', [h]);
    return { salt: b64(u?.salt ?? mac('salt', h).subarray(0, 16)) };
  });
  app.get('/api/auth/door', limit(60), async () => ({ door: await door() }));
  app.post('/api/auth/join', limit(6, '10 minutes'), async (req, reply) => {
    const b = req.body ?? {}, h = handleOf(b.handle);
    if (!puzzleOk(b.puzzle, b.answer)) throw fail(400, 'That took too long. Please try again.');
    const auth = await slow(bytes(b.auth, 32)), rec = await slow(bytes(b.recAuth, 32));
    const pub = bytes(b.accountPub, 2592); if (pub.length !== 2592) throw fail(400, 'bad key');
    const id = await tx(async (c) => {
      if ((await c.query('SELECT 1 FROM retired_handles WHERE handle=$1', [h])).rowCount) throw fail(409, 'That username is taken.');
      const r = await c.query(`INSERT INTO users(handle,salt,auth_hash,rec_hash,account_pub,wrapped,rec_wrapped)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (handle) DO NOTHING RETURNING id`,
        [h, bytes(b.salt, 16), auth, rec, pub, bytes(b.wrapped, 128), bytes(b.recWrapped, 128)]);
      if (!r.rowCount) throw fail(409, 'That username is taken.');
      await admit(c, b.invite);
      return r.rows[0].id;
    });
    await startSession(reply, id);
    return { ok: true };
  });
  app.post('/api/auth/login', limit(12), async (req, reply) => {
    const h = handleOf(req.body?.handle), key = bytes(req.body?.auth, 32), slot = `in\0${h}\0${req.ip}`;
    if (!attempt(slot)) throw fail(429, 'Too many wrong tries. Wait 15 minutes.');
    const u = await one('SELECT * FROM users WHERE handle=$1', [h]);
    if (!(await check(key, u?.auth_hash))) throw fail(401, 'Wrong username or password.');
    if (u.banned_at) throw fail(403, 'This account has been closed.');
    misses.delete(slot);
    await startSession(reply, u.id);
    return { handle: u.handle, wrapped: b64(u.wrapped), accountPub: b64(u.account_pub) };
  });
  // The recovery code signs you in so you can set a new password; the account key itself doesn't change.
  app.post('/api/auth/recover', limit(8), async (req, reply) => {
    const h = handleOf(req.body?.handle), key = bytes(req.body?.recAuth, 32), slot = `rec\0${h}\0${req.ip}`;
    if (!attempt(slot)) throw fail(429, 'Too many wrong tries. Wait 15 minutes.');
    const u = await one('SELECT * FROM users WHERE handle=$1', [h]);
    if (!(await check(key, u?.rec_hash))) throw fail(401, 'That username and recovery code don’t match.');
    if (u.banned_at) throw fail(403, 'This account has been closed.');
    await startSession(reply, u.id);
    return { handle: u.handle, recWrapped: b64(u.rec_wrapped), accountPub: b64(u.account_pub) };
  });
  app.post('/api/auth/password', { preHandler: signedIn, ...limit(8) }, async (req) => {
    const b = req.body ?? {}, u = await one('SELECT auth_hash, rec_hash FROM users WHERE id=$1', [req.me.id]);
    const ok = b.oldAuth ? await check(bytes(b.oldAuth, 32), u.auth_hash) : await check(bytes(b.recAuth, 32), u.rec_hash);
    if (!ok) throw fail(401, 'That isn’t right.');
    await q('UPDATE users SET salt=$2, auth_hash=$3, wrapped=$4 WHERE id=$1', [req.me.id, bytes(b.salt, 16), await slow(bytes(b.auth, 32)), bytes(b.wrapped, 128)]);
    await q('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [req.me.id, req.me.token_hash]);
    recheck([req.me.id]);                     // other devices lose their sessions; a lost or stolen one is taken out of chats from the device list
    return { ok: true };
  });
  // A new recovery code, for when the old one may have been seen. Needs the password; other sessions end, as with a new password.
  app.post('/api/auth/recovery', { preHandler: signedIn, ...limit(6) }, async (req) => {
    const b = req.body ?? {}, u = await one('SELECT auth_hash FROM users WHERE id=$1', [req.me.id]);
    if (!(await check(bytes(b.auth, 32), u.auth_hash))) throw fail(401, 'Wrong password.');
    await q('UPDATE users SET rec_hash=$2, rec_wrapped=$3 WHERE id=$1', [req.me.id, await slow(bytes(b.recAuth, 32)), bytes(b.recWrapped, 128)]);
    await q('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [req.me.id, req.me.token_hash]);
    recheck([req.me.id]);
    return { ok: true };
  });
  app.get('/api/me', { preHandler: signedIn }, async (req) => {
    const u = await one('SELECT handle, account_pub, used_bytes FROM users WHERE id=$1', [req.me.id]);
    return { handle: u.handle, accountPub: b64(u.account_pub), device: req.me.device_id, used: Number(u.used_bytes) };
  });
  app.post('/api/auth/logout', { preHandler: signedIn }, async (req, reply) => {
    const chats = await chatsOf(req.me.id);
    if (req.me.device_id) await q('DELETE FROM devices WHERE id=$1', [req.me.device_id]);      // takes its session with it
    await q('DELETE FROM sessions WHERE token_hash=$1', [req.me.token_hash]);
    reply.clearCookie(COOKIE, { path: '/', secure: true });
    recheck([req.me.id]); for (const c of chats) nudgeChat(c, [], 'roster').catch(() => {});
    return { ok: true };
  });
  app.get('/api/devices', { preHandler: signedIn }, async (req) => ({ devices: (await q('SELECT id,name,created_at,last_seen FROM devices WHERE user_id=$1 ORDER BY last_seen DESC', [req.me.id])).rows }));
  app.post('/api/devices', { preHandler: signedIn }, async (req, reply) => {
    const id = req.body?.id; if (!isUuid(id)) throw fail(400, 'bad device');
    const name = String(req.body?.name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40);
    const r = await q(`INSERT INTO devices(id,user_id,name) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET last_seen=now() WHERE devices.user_id=$2 RETURNING id`, [id, req.me.id, name]);
    if (!r.rowCount) throw fail(409, 'bad device');
    await q(`UPDATE sessions SET device_id=$2, expires_at=now() + $3 * interval '1 day' WHERE token_hash=$1`, [req.me.token_hash, id, DAYS]);
    reply.setCookie(COOKIE, req.cookies[COOKIE], cookieFor);
    return { ok: true };
  });
  app.delete('/api/devices/:id', { preHandler: signedIn }, async (req) => {
    if (!isUuid(req.params.id)) throw fail(400, 'bad device');
    await q('DELETE FROM devices WHERE id=$1 AND user_id=$2', [req.params.id, req.me.id]);
    recheck([req.me.id]); for (const c of await chatsOf(req.me.id)) nudgeChat(c, [], 'roster').catch(() => {});
    return { ok: true };
  });
  app.post('/api/auth/delete', { preHandler: signedIn, ...limit(6) }, async (req, reply) => {
    const u = await one('SELECT auth_hash FROM users WHERE id=$1', [req.me.id]);
    if (!(await check(bytes(req.body?.auth, 32), u.auth_hash))) throw fail(401, 'Wrong password.');
    await closeAccount(req.me.id);
    reply.clearCookie(COOKIE, { path: '/', secure: true });
    return { ok: true };
  });
}
const chatsOf = async (id) => (await q('SELECT chat_id FROM chat_members WHERE user_id=$1', [id])).rows.map((r) => r.chat_id);
export async function closeAccount(id) {
  const chats = await chatsOf(id);
  await deleteFilesOf(id);
  for (const r of (await q('SELECT chat_id FROM chat_members WHERE chat_id = ANY($1::text[]) GROUP BY chat_id HAVING count(*) = 1', [chats])).rows) await dropChatFiles(r.chat_id);   // chats only they were left in go, with everyone's files
  await tx(async (c) => {
    await c.query(`DELETE FROM log WHERE kind='message' AND device_id IN (SELECT id FROM devices WHERE user_id=$1)`, [id]);   // what they said is gone from the server too
    await c.query('INSERT INTO retired_handles SELECT handle FROM users WHERE id=$1 ON CONFLICT DO NOTHING', [id]);
    for (const chat of chats) await handOver(c, chat, id);
    await c.query('DELETE FROM users WHERE id=$1', [id]);
    await c.query('DELETE FROM chats WHERE NOT EXISTS (SELECT 1 FROM chat_members m WHERE m.chat_id=chats.id)');
  });
  recheck([id]); for (const c of chats) nudgeChat(c, [], 'roster').catch(() => {});
}
/** If the owner goes, the longest-standing admin (else member) takes over. */
export async function handOver(c, chat, leaving) {
  await c.query(`UPDATE chat_members SET role='owner' WHERE chat_id=$1 AND user_id=(
     SELECT user_id FROM chat_members WHERE chat_id=$1 AND user_id<>$2 ORDER BY (role='admin') DESC, joined LIMIT 1)
     AND EXISTS (SELECT 1 FROM chat_members WHERE chat_id=$1 AND user_id=$2 AND role='owner')`, [chat, leaving]);
}
export { nudge };
