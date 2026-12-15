// The attacks from the December 2026 review, kept as tests so they stay closed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as mls from 'ts-mls';
import * as acct from '../core/account.js';
import * as B from '../core/bytes.js';
import { boot, halt, person, device, befriend, shared, until, texts, sql, PW } from './world.mjs';
const all = [], P = async (h) => { const e = await person(h); all.push(e); return e; }, keep = (e) => { all.push(e); return e; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
before(() => boot()); after(async () => { for (const e of all) e.stop(); await halt(); });
const uid = async (h) => (await sql.query('select id from users where handle=$1', [h])).rows[0].id;
const friendsSql = async (x, y) => { const [i, j] = [await uid(x), await uid(y)]; for (const [p, q] of [[i, j], [j, i]]) await sql.query(`insert into people(user_id,other_id,state) values ($1,$2,'friends') on conflict (user_id,other_id) do update set state='friends'`, [p, q]); };
const raw = (e, c, obj) => c.one(async () => e.m.api.post(`/api/chats/${c.id}/log`, { kind: 'message', cid: B.hex(B.rand(9)), body: B.b64(await c.group.encrypt(obj)) }));
const rawBytes = (e, c, bytes) => c.one(async () => { const g = c.group, r = await mls.createApplicationMessage({ context: await g.ctx(), state: g.state, message: bytes }); g.state = r.newState; return e.m.api.post(`/api/chats/${c.id}/log`, { kind: 'message', cid: B.hex(B.rand(9)), body: B.b64(mls.encode(mls.mlsMessageEncoder, r.message)) }); });
const propose = (e, c, proposal) => c.one(async () => { const g = c.group, r = await mls.createProposal({ context: await g.ctx(), state: g.state, proposal }); g.state = { ...r.newState, unappliedProposals: {} }; return e.m.api.post(`/api/chats/${c.id}/log`, { kind: 'message', cid: B.hex(B.rand(9)), body: B.b64(mls.encode(mls.mlsMessageEncoder, r.message)) }); });
const J = (x) => new Response(JSON.stringify(x), { status: 200, headers: { 'content-type': 'application/json' } });
const hook = (e, fn) => { const orig = e.m.api.fetch; e.m.api.fetch = async (url, init = {}) => (await fn(url, init)) ?? orig(url, init); };
const pair = async (x, y) => { const a = await P(x), b = await P(y); await befriend(a, b); const ca = await a.openDirect(y), cb = await shared(b, ca); await ca.send({ t: 'm', b: 'before' }); await until(() => texts(cb).includes('before'), 'before'); return { a, b, ca, cb }; };
const trio = async (x, y, z) => { const a = await P(x), b = await P(y), m = await P(z); await befriend(a, b); await befriend(a, m); const ca = await a.openGroup('G', [y, z]); const cb = await shared(b, ca), cm = await shared(m, ca); await ca.send({ t: 'm', b: 'before' }); await until(() => texts(cb).includes('before') && texts(cm).includes('before'), 'before'); return { a, b, m, ca, cb, cm }; };

test('a server that lists its own account in a group gets nobody to add it', async () => {
  const a = await P('asv1'), b = await P('bsv1'), g = await P('ghost1'); await befriend(a, b); const ca = await a.openGroup('Family', ['bsv1']); await shared(b, ca);
  await friendsSql('asv1', 'ghost1'); await sql.query('insert into chat_members(chat_id,user_id) values ($1,$2)', [ca.id, await uid('ghost1')]);
  ca.tidied = 0; await ca.sync(); await ca.send({ t: 'm', b: 'the secret plan' }); await sleep(500); assert.ok(!ca.group.people().includes('ghost1')); assert.ok(!g.chats.get(ca.id)?.ready);
});
test('a direct chat stays two people, even when the server calls it a group', async () => {
  const a = await P('asv2'), b = await P('bsv2'), g = await P('ghost2'); await befriend(a, b); const ca = await a.openDirect('bsv2'); await shared(b, ca);
  await friendsSql('asv2', 'ghost2'); await sql.query('insert into chat_members(chat_id,user_id) values ($1,$2)', [ca.id, await uid('ghost2')]); await sql.query(`update chats set kind='group', pair=null where id=$1`, [ca.id]); await sql.query(`update chat_members set role='owner' where chat_id=$1`, [ca.id]);
  await a.refreshChats(); ca.tidied = 0; await ca.sync(); await sleep(300); assert.equal(ca.kind, 'direct'); assert.equal(ca.peer, 'bsv2'); assert.ok(!ca.group.people().includes('ghost2')); assert.ok(!g.chats.get(ca.id)?.ready);
});
test('after losing track, a device won’t rejoin a group the server made up', async () => {
  const a = await P('asv3'), b = await P('bsv3'); await befriend(a, b); const ca = await a.openGroup('Family', ['bsv3']); const cb = await shared(b, ca); await ca.send({ t: 'm', b: 'hi' }); await until(() => texts(cb).length, 'b');
  const ghost = await acct.identity(B.rand(32)), gdev = await a.m.group.newDeviceKeys('ghostz', B.uuid(), ghost), gg = await a.m.group.Group.found(gdev, async () => true, ca.id);
  const kps = (await sql.query(`select k.body from key_packages k join devices d on d.id=k.device_id join users u on u.id=d.user_id where u.handle='asv3' and not k.last_resort limit 1`)).rows.map((r) => new Uint8Array(r.body));
  await gg.change({ add: kps }); const info = B.b64(await gg.info()); let gap = true; const posted = [];
  hook(a, async (url, init) => { if (url.includes(`/api/chats/${ca.id}/log?since`)) { if (gap) { gap = false; return J({ epoch: 9, gap: true, entries: [] }); } return J({ epoch: 9, gap: false, entries: [] }); }
    if (url.endsWith(`/api/chats/${ca.id}/info`)) return J({ epoch: gg.epoch, info }); if (url.endsWith(`/api/chats/${ca.id}/log`) && init.method === 'POST') { posted.push(JSON.parse(init.body)); return J({ seq: 1000 + posted.length, at: new Date().toISOString() }); } });
  await ca.sync().catch(() => {}); await ca.send({ t: 'm', b: 'family secret' }); await sleep(300);
  assert.ok(ca.alarm, 'the chat closes'); assert.ok(!ca.group.people().includes('ghostz')); for (const p of posted) await assert.rejects(gg.apply(B.unb64(p.body)));
});
test('a friend’s key swapped on a new device is no longer “checked in person”', async () => {
  const a = await P('asv4'), b = await P('bsv4'); await befriend(a, b); const ca = await a.openDirect('bsv4'); await shared(b, ca); await a.putKv('ok:bsv4', a.known.bsv4);
  const fake = await acct.identity(B.rand(32)); await sql.query('update users set account_pub=$1 where handle=$2', [Buffer.from(fake.publicKey), 'bsv4']); await sql.query(`delete from vault_kv where key='pin:bsv4'`);
  const phone = keep(await device()); await phone.login('asv4', PW); await phone.ready; assert.notEqual(phone.kv['ok:bsv4'], phone.known.bsv4);
});
test('crafted messages from a member can’t jam a chat', async () => {
  const { a, b, ca, cb } = await pair('ann1', 'bnn1');
  await raw(b, cb, null); await raw(b, cb, { t: 'm', b: 'x', f: [{ id: { toString: 1 }, k: 'a', size: 1, n: 1 }] }); await raw(b, cb, { t: 'sys', removed: ['ann1'] }); await raw(b, cb, { t: 'gap' });
  await rawBytes(b, cb, B.pad(B.te.encode('{"t":"m","b":"x","z":' + '['.repeat(60000) + ']'.repeat(60000) + '}'))); await raw(b, cb, { t: 'm', b: 'after' });
  await until(() => texts(ca).includes('after'), 'later messages still arrive'); assert.equal(ca.view.list.filter((m) => m.sys === 'removed' || m.sys === 'gap').length, 0, 'no made-up notices');
  await ca.send({ t: 'm', b: 'can I talk' }); await until(() => texts(cb).includes('can I talk'), 'and reply');
  const a2 = keep(await a.crash()); await a2.start(); await a2.ready; const c2 = a2.chats.get(ca.id); await c2.sync(); assert.ok(texts(c2).includes('after') && texts(c2).includes('before'));
});
test('loose proposals are ignored: nobody becomes unremovable, nobody is removed in the owner’s name', async () => {
  const { a, b, m, ca, cb, cm } = await trio('ap1', 'bp1', 'mp1'), leaf = (c, h) => c.group.members().find((x) => x.handle === h).leaf;
  await propose(m, cm, { proposalType: mls.defaultProposalTypes.remove, remove: { removed: leaf(cm, 'mp1') } }); await propose(m, cm, { proposalType: mls.defaultProposalTypes.remove, remove: { removed: leaf(cm, 'bp1') } });
  await sleep(300); await ca.sync(); ca.sent = 99; await ca.sync(); await ca.send({ t: 'm', b: 'owner speaks' }); await until(() => texts(cb).includes('owner speaks'), 'bob still here and hears it');
  assert.ok(ca.group.people().includes('bp1')); await ca.remove('mp1'); assert.ok(!ca.group.people().includes('mp1'));
});
test('a member can’t rename a group quietly, or remove someone', async () => {
  const { a, b, m, ca, cb, cm } = await trio('ar1', 'br1', 'mr1'); await raw(m, cm, { t: 'n', name: 'Renamed by a member', quiet: true }); await raw(m, cm, { t: 'm', b: 'marker' }); await until(() => texts(ca).includes('marker'), 'm'); assert.equal(ca.view.name, 'G');
  await cm.one(async () => { const r = await cm.group.change({ drop: cm.group.members().filter((x) => x.handle === 'br1').map((x) => x.device) }); await m.m.api.post(`/api/chats/${cm.id}/log`, { kind: 'commit', epoch: r.epoch, body: B.b64(r.commit), info: B.b64(await cm.group.info()) }); });
  await sleep(400); await ca.sync(); await cb.sync(); assert.ok(ca.alarm, 'refused, and said so'); assert.ok(ca.group.people().includes('br1'));
});
test('a ReInit commit is refused instead of freezing the app', async () => {
  const { ca, cm, m } = await trio('ai1', 'bi1', 'mi1');
  await cm.one(async () => { const g = cm.group, ep = g.epoch, r = await mls.createCommit({ context: await g.ctx(), state: g.state, extraProposals: [{ proposalType: mls.defaultProposalTypes.reinit, reinit: { groupId: B.rand(16), version: mls.protocolVersions.mls10, cipherSuite: g.state.groupContext.cipherSuite, extensions: [] } }] }); g.state = r.newState; await m.m.api.post(`/api/chats/${cm.id}/log`, { kind: 'commit', epoch: ep, body: B.b64(mls.encode(mls.mlsMessageEncoder, r.commit)), info: B.b64(B.rand(40)) }).catch(() => {}); });
  await sleep(400); await ca.sync().catch(() => {}); assert.equal(ca.group.state.groupActiveState.kind, 'active');
});
test('a member can’t plant someone else’s name, and the real person isn’t locked out', async () => {
  const { a, ca, cm, m } = await trio('ac1', 'bc1', 'mc1'); cm.group.pins = async () => true; const fake = await acct.identity(B.rand(32)), fdev = await m.m.group.newDeviceKeys('carol', B.uuid(), fake), kp = await m.m.group.newKeyPackage(fdev);
  await cm.one(async () => { const r = await cm.group.change({ add: [B.unb64(kp.body)] }); await m.m.api.post(`/api/chats/${cm.id}/log`, { kind: 'commit', epoch: r.epoch, body: B.b64(r.commit), info: B.b64(await cm.group.info()) }); });
  await sleep(400); await ca.sync(); assert.ok(!ca.group.people().includes('carol')); assert.equal(a.known.carol, undefined);
  const carol = await P('carol'); await carol.ask('ac1'); await a.person('carol', 'accept'); assert.deepEqual(a.mismatch, []);
});
test('one bad key package doesn’t stop clean-up; signing a device out takes it out of your chats', async () => {
  const a = await P('atd'), b = await P('btd'), m = await P('mtd'); await befriend(a, b); await befriend(a, m); const ca = await a.openGroup('G', ['btd', 'mtd']); await shared(b, ca); await shared(m, ca);
  const phone = keep(await device()); await phone.login('btd', PW); await phone.ready; await until(() => phone.chats.get(ca.id)?.ready, 'phone in'); const pid = phone.me.device;
  await m.logout(); const m2 = keep(await device()); m2.topUp = async () => {}; m2.refreshChats = async () => {}; await m2.login('mtd', PW); await m2.ready.catch(() => {}); await m2.m.api.post('/api/keys', { keys: [{ ref: B.b64(B.rand(32)), body: B.b64(B.rand(64)), lastResort: true }] });
  phone.stop(); await b.signOutDevice(pid); await until(() => !ca.group.members().some((x) => x.device === pid) || (ca.sync(), false), 'phone gone from the group keys', 10000).catch((e) => { console.error('PID', pid.slice(0,4), 'CA', ca.alarm, ca.gone, ca.group?.members().map((x) => x.handle + ':' + x.device.slice(0,4)).join(','), 'B', [...b.chats.values()].map((c) => c.id === ca.id && c.group?.members().map((x) => x.handle + ':' + x.device.slice(0,4)).join(','))); throw e; });
});
test('someone signed out everywhere stays in the group, nobody’s chat closes, and they get back in', async () => {
  const { a, b, m, ca, cb } = await trio('aso', 'bso', 'mso'); await m.logout(); cb.tidied = 0; await cb.tidy(); await ca.sync(); await cb.sync();
  assert.ok(!ca.alarm && !cb.alarm, `no alarm: ${ca.alarm ?? cb.alarm}`); assert.ok(ca.group.people().includes('mso'), 'their last keys stay until they’re back');
  const m2 = keep(await device()); await m2.login('mso', PW); await m2.ready; const c2 = await shared(m2, ca); await ca.send({ t: 'm', b: 'welcome back' }); await until(() => texts(c2).includes('welcome back'), 'back in');
  await until(async () => { await cb.sync(); return ca.group.members().filter((x) => x.handle === 'mso').length === 1 || (ca.sync(), false); }, 'the old device is cleared once they’re back', 10000); assert.ok(!ca.alarm && !cb.alarm && !c2.alarm);
});
test('a member list a few seconds old doesn’t close a chat when someone leaves', async () => {
  const { a, b, m, ca, cb, cm } = await trio('ast', 'bst', 'mst'); a.stop(); await cm.leave(); cb.tidied = 0; await cb.tidy(); assert.ok(!cb.group.people().includes('mst'));
  await ca.sync(); assert.ok(!ca.alarm, `no alarm: ${ca.alarm}`); assert.ok(!ca.group.people().includes('mst'));
});
