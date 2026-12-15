import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, halt, device, person, befriend, shared, until, texts, sql, PW } from './world.mjs';
const all = []; const p = async (h) => { const e = await person(h); all.push(e); return e; };
before(() => boot()); after(async () => { for (const e of all) e.stop(); await halt(); });

test('two people talk; nothing can be sent before accepting', async () => {
  const ann = await p('ann'), bob = await p('bob');
  await assert.rejects(ann.openDirect('bob'), /accept/);
  await ann.ask('bob'); await assert.rejects(ann.openDirect('bob'), /accept/);
  await until(() => bob.people.asking.length === 1, 'bob sees the request'); await bob.person('ann', 'accept'); await ann.refreshPeople();
  const a = await ann.openDirect('bob'); await a.send({ t: 'm', b: 'hello bob' }); const b = await shared(bob, a);
  await until(() => texts(b).includes('hello bob'), 'bob reads it'); await b.send({ t: 'm', b: 'hi ann', r: b.view.list.find((m) => m.text).seq });
  await until(() => texts(a).join() === 'hello bob,hi ann', 'ann reads the reply'); assert.equal(a.view.list.at(-1).from, 'bob');
  const s = a.view.list.at(-1).seq; await a.send({ t: 'r', s, e: '❤️' }); await until(() => b.view.list.at(-1).reactions['❤️']?.[0] === 'ann', 'reaction');
  await b.send({ t: 'e', s, b: 'hi ann!' }); await until(() => texts(a).at(-1) === 'hi ann!', 'edit');
  await a.send({ t: 'e', s, b: 'forged' }); await a.send({ t: 'd', s }); await a.send({ t: 'm', b: 'end' }); await until(() => texts(b).at(-1) === 'end', 'after forgery'); assert.equal(texts(b)[1], 'hi ann!');
  await b.send({ t: 'd', s }); await until(() => texts(a)[1] === '[deleted]', 'delete'); assert.ok(!JSON.stringify(a.events).includes('hi ann'));
  assert.equal(await ann.safetyNumber('bob'), await bob.safetyNumber('ann'));
  await bob.person('ann', 'block'); await a.send({ t: 'm', b: 'blocked?' }); await until(() => a.view.list.at(-1).failed, 'refused once blocked');
});

test('a group: add, talk, remove, and the removed person reads nothing more', async () => {
  const [cat, dan, eli] = [await p('cat'), await p('dan'), await p('eli')]; await befriend(cat, dan); await befriend(cat, eli);
  const c = await cat.openGroup('Night shift', ['dan', 'eli']); const d = await shared(dan, c), e = await shared(eli, c);
  await until(() => dan.title(d) === 'Night shift' && eli.title(e) === 'Night shift', 'name arrives');
  await Promise.all([c, d, e].flatMap((x, i) => [1, 2, 3, 4].map((n) => x.send({ t: 'm', b: `${i}-${n}` })))); for (const x of [c, d, e]) await until(() => texts(x).length === 12, 'all twelve');
  assert.deepEqual(texts(c), texts(d)); assert.deepEqual(texts(d), texts(e));
  await assert.rejects(d.remove('eli'), /can’t remove/); await d.send({ t: 'm', b: 'still fine after a refused removal' });
  await c.remove('eli'); await until(() => e.gone, 'eli is told'); await c.send({ t: 'm', b: 'without eli' }); await until(() => texts(d).at(-1) === 'without eli', 'dan reads on'); assert.ok(!texts(e).includes('without eli')); assert.deepEqual(d.people.sort(), ['cat', 'dan']);
  await c.add(['eli']); await until(() => !e.gone && e.group?.active, 'eli is back'); await c.send({ t: 'm', b: 'welcome back' }); await until(() => texts(e).at(-1) === 'welcome back', 'eli reads again'); assert.ok(!texts(e).includes('without eli'));
  await e.leave(); await until(() => !d.people.includes('eli'), 'a leaver’s keys are cleared out'); await until(() => texts(d).length > 0, 'fine');
});

test('messages wait for someone who is away; offline sending waits its turn', async () => {
  const fay = await p('fay'), gus = await p('gus'); await befriend(fay, gus); gus.stop();
  const f = await fay.openDirect('gus'); await f.send({ t: 'm', b: 'while you were out' }); await f.sync();
  const g2 = await gus.crash(); all.push(g2); await g2.start(); await g2.ready; const g = await shared(g2, f); await until(() => texts(g)[0] === 'while you were out', 'waiting message');
  fay.net.down = true; await f.send({ t: 'm', b: 'from a tunnel' }); assert.equal(f.view.list.at(-1).pending, true); fay.net.down = false; await f.sync(); await until(() => texts(g).at(-1) === 'from a tunnel', 'sent after reconnecting');
});

test('a lost reply or a crash never doubles or loses a message', async () => {
  const hal = await p('hal'), ivy = await p('ivy'); await befriend(hal, ivy); const h = await hal.openDirect('ivy'), i = await shared(ivy, h);
  hal.net.loseReplyTo = (m, u, b) => m === 'POST' && u.endsWith('/log') && b.includes('"message"'); await h.send({ t: 'm', b: 'once' }); await until(() => texts(i).includes('once'), 'landed but unconfirmed');
  const again = await hal.crash(); all.push(again); await again.start(); await again.ready; const h2 = again.chats.get(h.id); await until(() => !h2.outbox.length, 'confirmed'); await h2.send({ t: 'm', b: 'twice' }); await until(() => texts(i).join() === 'once,twice', 'exactly one of each'); assert.deepEqual(texts(h2), ['once', 'twice']);
  again.net.loseReplyTo = (m, u, b) => m === 'POST' && u.endsWith('/log') && b.includes('"commit"'); h2.sent = 99; await h2.sync(); await h2.send({ t: 'm', b: 'after new keys' }); await until(() => texts(i).at(-1) === 'after new keys', 'lost reply to a key change');
});

test('a new phone shows everything and can talk at once; signing it out removes it', async () => {
  const jo = await p('joe'), kim = await p('kim'); await befriend(jo, kim); const j = await jo.openDirect('kim'), k = await shared(kim, j);
  await j.send({ t: 'm', b: 'one' }); await until(() => texts(k).length === 1, 'one'); await k.send({ t: 'm', b: 'two' }); await until(() => texts(j).length === 2, 'two'); await j.sync(); jo.stop();
  const phone = await device(); all.push(phone); await assert.rejects(phone.login('joe', 'wrong password!!'), /Wrong username or password/); await phone.login('JOE', PW); await phone.ready;
  const n = await shared(phone, j); await until(() => texts(n).join() === 'one,two', 'history on the new phone'); await n.send({ t: 'm', b: 'from my new phone' }); await until(() => texts(k).at(-1) === 'from my new phone', 'kim reads it'); assert.equal(k.view.list.at(-1).from, 'joe');
  await k.send({ t: 'm', b: 'to both' }); const old = await jo.crash(); all.push(old); await old.start(); await old.ready; const o = old.chats.get(j.id); await until(() => texts(o).at(-1) === 'to both' && texts(n).at(-1) === 'to both', 'both devices'); assert.deepEqual(texts(o), texts(n));
  assert.equal(k.group.members().length, 3); await phone.logout(); k.tidied = 0; await k.tidy(); assert.equal(k.group.members().length, 2); assert.equal(await phone.m.db.get('me'), undefined);
});

test('recovery code sets a new password and keeps history; account deletion retires the name', async () => {
  const lou = await p('lou'), max = await p('max'); await befriend(lou, max); const l = await lou.openDirect('max'); await l.send({ t: 'm', b: 'keep me' }); await l.sync();
  const d = await device(); all.push(d); await assert.rejects(d.recover('lou', max.code, 'another good password'), /don’t match/); await d.recover('lou', lou.code.toLowerCase().replaceAll('-', ' '), 'another good password'); await d.ready; const x = await shared(d, l); await until(() => texts(x)[0] === 'keep me', 'history');
  const e = await device(); all.push(e); await assert.rejects(e.login('lou', PW), /Wrong/); await until(() => lou.me === null, 'the old session is signed out and wiped');
  await assert.rejects(d.newRecoveryCode('nope nope nope'), /Wrong password/); const fresh = await d.newRecoveryCode('another good password');
  const g = await device(); all.push(g); await assert.rejects(g.recover('lou', lou.code, 'a third good password'), /don’t match/); await g.recover('lou', fresh, 'a third good password'); await g.ready;
  await until(() => d.me === null, 'using the new code signs out the device that made it'); const h = await device(); all.push(h); await h.login('lou', 'a third good password'); await h.ready; const y = await shared(h, l); await until(() => texts(y)[0] === 'keep me', 'history after the new code');
  await assert.rejects(h.deleteAccount('nope nope nope'), /Wrong/); await h.deleteAccount('a third good password'); const f = await device(); await assert.rejects(f.join('lou', PW), /taken/); assert.equal((await sql.query(`select count(*)::int n from vault v where not exists (select 1 from users u where u.id=v.user_id)`)).rows[0].n, 0);
});

test('a dishonest server can’t slip itself in', async () => {
  const ned = await p('ned'), oda = await p('oda'); await befriend(ned, oda); const c = await ned.openDirect('oda'); await shared(oda, c); await c.send({ t: 'm', b: 'ok' });
  const { group: G } = ned.m, fake = (await import('../core/account.js')), key = await fake.identity(crypto.getRandomValues(new Uint8Array(32)));
  const dev = await G.newDeviceKeys('oda', crypto.randomUUID(), key), info = (await sql.query('select group_info from chats where id=$1', [c.id])).rows[0].group_info;
  await assert.rejects(G.Group.enter(dev, async () => true, new Uint8Array(info), c.id), /not a member/);
  // swap the key the server vouches for: the app must refuse, not shrug
  await sql.query('update users set account_pub=$1 where handle=$2', [Buffer.from(key.publicKey), 'oda']); await ned.refreshPeople(); assert.deepEqual(ned.mismatch, ['oda']);
});

test('the server holds nothing readable', async () => {
  const pat = await p('pat'), quin = await p('quin'); await befriend(pat, quin); const c = await pat.openGroup('Zebra crossing', ['quin']), d = await shared(quin, c); await c.send({ t: 'm', b: 'the eagle has landed' }); await until(() => texts(d).length === 1, 'read'); await c.sync(); await d.sync();
  const needles = ['the eagle has landed', 'Zebra crossing', PW, pat.code]; const b64 = (s) => Buffer.from(s).toString('base64').slice(2, -4);
  for (const { tablename: t } of (await sql.query(`select tablename from pg_tables where schemaname='public'`)).rows) { const dump = (await sql.query(`select * from ${t}`)).rows.map((r) => Object.values(r).map((v) => (Buffer.isBuffer(v) ? v.toString('latin1') : JSON.stringify(v) ?? '')).join('|')).join('\n'); for (const n of needles) assert.ok(!dump.includes(n) && !dump.includes(b64(n)), `${n} in ${t}`); }
  const key = Buffer.from(pat.me.key).toString('base64'); for (const [, url, body] of pat.net.seen) for (const n of [...needles, key, b64(PW)]) assert.ok(!String(body ?? '').includes(n) && !url.includes(n), `${n.slice(0, 8)} sent to ${url}`);
});
