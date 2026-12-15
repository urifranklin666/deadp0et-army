import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { boot, halt, person, device, befriend, shared, until, sql, MEDIA, PW } from './world.mjs';
const A = 'http://localhost:8895'; let a, b, x, c, d, key; const admin = async (method, path, body, over = {}) => { const r = await fetch('http://127.0.0.1:8895/api' + path, { method, headers: { origin: A, 'x-forwarded-host': '', ...(body ? { 'content-type': 'application/json' } : {}), ...(key ? { authorization: `Bearer ${key}` } : {}), ...over }, body: body && JSON.stringify(body) }); return { s: r.status, ...(r.headers.get('content-type')?.includes('json') ? await r.json() : { bytes: new Uint8Array(await r.arrayBuffer()) }) }; };
before(async () => { await boot({ ADMIN_ORIGIN: 'http://127.0.0.1:8895', ADMIN_PORT: '8895' }); a = await person('ann'); b = await person('bob'); x = await person('xen'); await befriend(a, b); c = await a.openDirect('bob'); d = await shared(b, c); });
after(async () => { for (const e of [a, b, x]) e.stop(); await halt(); });
const O = { origin: 'http://127.0.0.1:8895' };
test('the back office is locked', async () => {
  assert.equal((await admin('GET', '/overview')).s, 401); assert.equal((await admin('POST', '/lock/set', { pass: 'a long passphrase' })).s, 403, 'wrong origin');
  assert.equal((await admin('POST', '/lock/set', { pass: 'short' }, O)).s, 400); key = (await admin('POST', '/lock/set', { pass: 'a long passphrase' }, O)).token; assert.ok(key); assert.equal((await admin('POST', '/lock/set', { pass: 'another passphrase' }, O)).s, 409);
  const k = key; key = null; assert.equal((await admin('POST', '/lock/open', { pass: 'nope nope nope' }, O)).s, 401); key = (await admin('POST', '/lock/open', { pass: 'a long passphrase' }, O)).token; assert.ok(key && key !== k); assert.equal((await admin('GET', '/overview')).people, 3);
});
test('a report carries what was picked, keeps its files, and can end an account', async () => {
  const bytes = crypto.getRandomValues(new Uint8Array(5000)), f = await b.m.files.sendFile(new Blob([bytes]), d.id); await d.send({ t: 'm', b: 'nasty thing', f: [{ ...f, type: 'image/webp', w: 5, h: 5 }] }); await d.send({ t: 'm', b: 'private other thing' });
  const m = await until(() => c.view.list.find((m) => m.text === 'nasty thing'), 'ann gets it');
  const mine = await a.m.files.sendFile(new Blob([bytes]), c.id); await a.report(c, 'bob', 'threat', 'please help', [m, { at: m.at, text: 'framed', files: [{ ...mine }] }]);
  await assert.rejects(a.report(c, 'ann', 'spam', '', []), /Nobody/); await b.m.files.dropFile(f.id);
  const { reports } = await admin('GET', '/reports'); assert.equal(reports.length, 1); assert.deepEqual([reports[0].about, reports[0].by, reports[0].reason], ['bob', 'ann', 'threat']); const id = reports[0].id, r = await admin('GET', `/reports/${id}`);
  assert.equal(r.messages[0].text, 'nasty thing'); assert.ok(!JSON.stringify(r).includes('private other thing')); assert.deepEqual(r.messages[1].files, [{ gone: true }], 'only files the reported person sent');
  const got = await a.m.files.getFile(r.messages[0].files[0], () => {}, async (n) => (await admin('GET', `/reports/${id}/files/${f.id}/${n}`)).bytes); assert.deepEqual(new Uint8Array(await got.arrayBuffer()), bytes, 'still there after the sender deleted it');
  const k = key; key = null; assert.equal((await admin('GET', `/reports/${id}/files/${f.id}/0`)).s, 401); key = k;
  assert.ok(!JSON.stringify((await sql.query('select * from reports')).rows).includes('nasty'), 'not in the database');
  await admin('POST', '/people/bob/ban', {}, O); await until(() => b.me === null, 'bob is signed out and cleared'); const again = await device(); await assert.rejects(again.login('bob', PW), /closed/);
  await until(() => !a.people.friends.length, 'gone from ann’s people'); await admin('POST', '/people/bob/unban', {}, O); await again.login('bob', PW); await again.ready; assert.equal(again.me.handle, 'bob'); again.stop();
  await admin('POST', '/people/bob/delete', {}, O); assert.equal((await admin('GET', '/reports')).reports[0].gone, true); assert.equal((await admin('GET', `/reports/${id}`)).messages.length, 2, 'evidence outlives the account');
  await admin('POST', `/reports/${id}/close`, { outcome: 'deleted', keep: true }, O); assert.equal((await admin('GET', '/overview')).reports, 0); await admin('POST', `/reports/${id}/erase`, {}, O); assert.ok(!existsSync(`${MEDIA}/held/${id}`)); assert.equal((await admin('GET', '/reports')).reports.length, 0);
});
test('the door: anyone, invites, nobody', async () => {
  const j = async (h, code) => { const e = await device(); await e.join(h, PW, code); await e.ready; e.stop(); }; await admin('POST', '/door', { door: 'invite' }, O); assert.equal(await (await device()).door(), 'invite'); await assert.rejects(j('una'), /need an invite/); await assert.rejects(j('una', 'wrongwrong12'), /doesn’t work/);
  const { code } = await admin('POST', '/invites', { uses: 1, note: 'for una' }, O); await assert.rejects(j('ann', code), /taken/); await j('una', ` ${code.toUpperCase()} `); await assert.rejects(j('uno', code), /used up/);
  await admin('POST', '/door', { door: 'closed' }, O); await assert.rejects(j('uno', code), /isn’t taking/); await admin('POST', '/door', { door: 'open' }, O); await j('uno');
});
