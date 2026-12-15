// The server-side attacks from the December 2026 review, kept as tests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import * as B from '../core/bytes.js';
import { boot, halt, person, befriend, shared, until, texts, sql, MEDIA, PW, ORIGIN } from './world.mjs';
const all = [], P = async (h) => { const e = await person(h); all.push(e); return e; };
const BASE = 'http://127.0.0.1:8894', ADM = 'http://127.0.0.1:8896';
before(() => boot({ ADMIN_ORIGIN: ADM, ADMIN_PORT: '8896', AUTH_LIMIT: '100000', RATE_LIMIT: '100000' })); after(async () => { for (const e of all) e.stop(); await halt(); });
const call = async (e, method, path, body, raw) => { const r = await fetch(BASE + path, { method, headers: { origin: ORIGIN, cookie: e?.jar.c ?? '', 'content-type': raw ? 'application/octet-stream' : 'application/json' }, body: raw ?? (body && JSON.stringify(body)) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const disk = () => readdirSync(MEDIA).filter((d) => d !== 'held').flatMap((d) => readdirSync(`${MEDIA}/${d}`)).length;
const up = async (e, chat, n) => { const r = await call(e, 'POST', '/api/files', { bytes: n + 16, chat }); await call(e, 'PUT', `/api/files/${r.j.id}/0`, null, new Uint8Array(n + 16).fill(7)); await call(e, 'POST', `/api/files/${r.j.id}/done`, {}); return r.j.id; };

test('strangers can’t send big bodies; only names on the open list get past the door', async () => {
  const t = Date.now(), r = await fetch(BASE + '/api/vault', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: 'x'.repeat(8e6) }).catch(() => ({ status: 'cut' }));
  assert.ok([401, 'cut'].includes(r.status)); assert.ok(Date.now() - t < 3000); assert.equal((await call(null, 'GET', '/api/auth/door')).s, 200);
});
test('a member can’t post noise as a group change, and a removes list can’t tie up the database', async () => {
  const a = await P('sa1'), b = await P('sb1'); await befriend(a, b); const c = await a.openGroup('G', ['sb1']); const d = await shared(b, c);
  assert.equal((await call(b, 'POST', `/api/chats/${c.id}/log`, { kind: 'commit', epoch: d.group.epoch, body: B.b64(B.rand(300)), info: B.b64(B.rand(300)) })).s, 400);
  assert.equal((await call(b, 'POST', `/api/chats/${c.id}/log`, { kind: 'message', body: B.b64(B.rand(300)) })).s, 400);
  const t = Date.now(); await call(b, 'POST', `/api/chats/${c.id}/log`, { kind: 'commit', epoch: d.group.epoch, body: 'AA==', info: 'AA==', removes: Array.from({ length: 200000 }, (_, i) => 'x' + i) }); assert.ok(Date.now() - t < 3000);
  await c.send({ t: 'm', b: 'still fine' }); await until(() => texts(d).includes('still fine'), 'the group still works');
});
test('a blocked person can’t touch the direct chat', async () => {
  const a = await P('sa2'), b = await P('sb2'); await befriend(a, b); const c = await a.openDirect('sb2'); const d = await shared(b, c); await a.person('sb2', 'block');
  const r = await d.group.change({}); assert.equal((await call(b, 'POST', `/api/chats/${c.id}/log`, { kind: 'commit', epoch: r.epoch, body: B.b64(r.commit), info: B.b64(await d.group.info()) })).s, 403);
});
test('uploads can’t reserve space they never send, and reported files count towards the total', async () => {
  const a = await P('sa3'), b = await P('sb3'); await befriend(a, b); const c = await a.openDirect('sb3'); await shared(b, c);
  assert.equal((await call(a, 'POST', '/api/files', { bytes: 200 * 1024 * 1024, chat: c.id })).s, 200); assert.equal((await call(a, 'POST', '/api/files', { bytes: 200 * 1024 * 1024, chat: c.id })).s, 200); assert.equal((await call(a, 'POST', '/api/files', { bytes: 100e6, chat: c.id })).s, 429);
  const f = await up(b, c.id, 100000); await call(a, 'POST', '/api/reports', { about: 'sb3', reason: 'spam', chat: c.id, messages: [{ text: 'x', files: [{ id: f, k: 'x', size: 1, type: 'image/png' }] }] });
  assert.ok(Number((await sql.query(`select bytes from reports`)).rows[0].bytes) >= 100000);
});
test('closing an account removes what they said and files in chats nobody is left in', async () => {
  const a = await P('sa4'), b = await P('sb4'); await befriend(a, b); const g = await a.openGroup('G', ['sb4']); const gb = await shared(b, g); await up(b, g.id, 50000); await gb.leave();
  const c = await a.openDirect('sb4'); const d = await shared(b, c); for (let i = 0; i < 3; i++) await c.send({ t: 'm', b: 'm' + i }); await until(() => texts(d).length === 3, 'sent');
  const files = disk(), dev = a.me.device; await a.deleteAccount(PW); assert.ok(disk() < files); assert.equal((await sql.query(`select count(*)::int n from log where device_id=$1 and kind='message'`, [dev])).rows[0].n, 0);
});
test('a stranger can’t lock someone out of their account', async () => {
  await P('sa5'); const bad = (ip) => fetch(BASE + '/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ handle: 'sa5', auth: B.b64(B.rand(32)) }) }).then((r) => r.status);
  const burst = await Promise.all(Array.from({ length: 30 }, () => bad('9.9.9.9'))); assert.ok(burst.filter((s) => s === 401).length <= 10, 'a burst can’t all be tried');
  const e = await (await import('./world.mjs')).device(); await e.login('sa5', PW); await e.ready; e.stop();
});
test('the back office can’t be jammed by someone else’s wrong guesses', async () => {
  const h = { origin: ADM, 'content-type': 'application/json' }; await fetch(ADM + '/api/lock/set', { method: 'POST', headers: h, body: JSON.stringify({ pass: 'the right long passphrase' }) });
  const tries = await Promise.all(Array.from({ length: 20 }, () => fetch(ADM + '/api/lock/open', { method: 'POST', headers: { ...h, 'x-forwarded-for': '7.7.7.7' }, body: JSON.stringify({ pass: 'wrong wrong wrong' }) }).then((r) => r.status)));
  assert.ok(tries.filter((s) => s === 401).length <= 8); const ok = await fetch(ADM + '/api/lock/open', { method: 'POST', headers: { ...h, 'x-forwarded-for': '8.8.8.8' }, body: JSON.stringify({ pass: 'the right long passphrase' }) }); assert.equal(ok.status, 200);
  const { token } = await ok.json(); await fetch(ADM + '/api/lock/close', { method: 'POST', headers: { ...h, authorization: `Bearer ${token}` }, body: '{}' }); assert.equal((await fetch(ADM + '/api/overview', { headers: { authorization: `Bearer ${token}` } })).status, 401);
});
test('the app answers on each of its own addresses and no other', async () => {
  const salt = (origin) => fetch(BASE + '/api/auth/salt', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ handle: 'nobody_here' }) }).then((r) => r.status);
  assert.equal(await salt(ORIGIN), 200); assert.equal(await salt('https://second.example'), 200); assert.equal(await salt('https://evil.example'), 403); assert.equal(await salt('https://second.example.evil'), 403);
});
