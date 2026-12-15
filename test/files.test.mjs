import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { boot, halt, person, befriend, shared, until, sql, MEDIA } from './world.mjs';
let a, b, x, c, d; before(async () => { await boot(); a = await person('ann'); b = await person('bob'); x = await person('xen'); await befriend(a, b); c = await a.openDirect('bob'); d = await shared(b, c); });
after(async () => { for (const e of [a, b, x]) e.stop(); await halt(); });
const onDisk = () => readdirSync(MEDIA, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath}/${f.name}`);
test('a file crosses sealed, survives a bad connection, and goes when deleted', async () => {
  const data = new Uint8Array(9 * 1024 * 1024); for (let i = 0; i < data.length; i += 65536) crypto.getRandomValues(data.subarray(i, i + 65536)); const mark = Buffer.from('GPS 51.5 -0.12 my house'); data.set(mark, 100);
  a.net.loseReplyTo = (m, u) => m === 'PUT' && u.endsWith('/1'); let p = 0; const f = await a.m.files.sendFile(new Blob([data]), c.id, (v) => { p = v; }); assert.equal(p, 1); assert.equal(f.n, 3);
  await c.send({ t: 'm', b: '', f: [{ ...f, type: 'image/webp', w: 10, h: 10 }] }); const got = await until(() => d.view.list.find((m) => m.files?.length)?.files[0], 'bob gets it');
  assert.ok(Buffer.from(await (await b.m.files.getFile(got)).arrayBuffer()).equals(Buffer.from(data))); for (const q of onDisk()) assert.ok(!readFileSync(q).includes(mark));
  await assert.rejects(x.m.files.getFile(got), /gone/); await assert.rejects(b.m.files.getFile({ ...got, n: 2 }));
  assert.equal(Number((await sql.query(`select used_bytes from users where handle='ann'`)).rows[0].used_bytes), data.length + 48);
  await b.m.files.dropFile(got.id); assert.equal(onDisk().length, 3); await a.m.files.dropFile(got.id); assert.equal(onDisk().length, 0); assert.equal(Number((await sql.query(`select used_bytes from users where handle='ann'`)).rows[0].used_bytes), 0);
});
test('limits hold', async () => {
  await assert.rejects(a.m.api.post('/api/files', { bytes: 300 * 1024 * 1024, chat: c.id }), /200 MB/); await assert.rejects(x.m.api.post('/api/files', { bytes: 10, chat: c.id }), /not in this chat/);
  await sql.query(`update users set used_bytes=2147483640 where handle='ann'`); await assert.rejects(a.m.api.post('/api/files', { bytes: 100, chat: c.id }), /2 GB/);
});
