// friend.mjs <url> <username>   A test person who accepts everyone and answers back. Keeps its password in tmp/friend-<username> (never committed).
import { build } from 'esbuild'; import { IDBFactory, IDBKeyRange, IDBRequest } from 'fake-indexeddb'; import WebSocket from 'ws'; import fs from 'node:fs'; import crypto from 'node:crypto'; import path from 'node:path';
Object.assign(globalThis, { IDBKeyRange, IDBRequest }); process.chdir(new URL('..', import.meta.url).pathname); fs.mkdirSync('tmp', { recursive: true });
const U = process.argv[2], H = process.argv[3], keep = `tmp/friend-${H}`, jar = {}, done = new Set();
await build({ stdin: { contents: `export * from './engine.js'; export { api, configure } from './api.js'; export { useStorage } from './db.js'; export * as files from './files.js'; export { what } from './fold.js';`, resolveDir: 'core' }, bundle: true, format: 'esm', platform: 'node', outfile: 'tmp/friend.core.mjs', logLevel: 'error', external: ['hash-wasm'] });
const m = await import(path.resolve('tmp/friend.core.mjs')); m.useStorage(new IDBFactory());
m.api.fetch = async (url, init = {}) => { const r = await fetch(url, { ...init, headers: { ...init.headers, origin: U, cookie: jar.c ?? '' } }), s = r.headers.get('set-cookie'); if (s) jar.c = s.split(';')[0]; return r; }; m.configure(U);
const e = new m.Engine(); e.deviceName = 'Test bot'; e.socket = () => { const w = new WebSocket(U.replace('http', 'ws') + '/api/live', { headers: { origin: U, cookie: jar.c ?? '' } }); w.on('error', () => {}); return w; };
const accept = async () => { for (const p of e.people.asking) await e.person(p.handle, 'accept').then(() => console.log('accepted a request')).catch(() => {}); };
e.on(async (t, d) => { try { if (t === 'people') await accept(); if (t === 'out') process.exit(1);
  if (t === 'arrived') for (const x of d.events) { const k = `${d.chat.id}:${x.seq}`; if (x.u === H || done.has(k) || Date.now() - new Date(x.at) > 6e5) continue; done.add(k); await new Promise((r) => setTimeout(r, 900)); const f = x.b.f ?? [];
    if (!f.length) { await d.chat.send({ t: 'm', b: `You said: ${x.b.b}`, r: x.seq }); continue; }
    const back = []; for (const y of f) back.push({ ...y, ...(await m.files.sendFile(await m.files.getFile(y), d.chat.id)) }); await d.chat.send({ t: 'm', b: '', f: back, r: x.seq }); await d.chat.send({ t: 'm', b: `Got it: ${m.what(f).toLowerCase()}. Here it is back.` }); } } catch (x) { console.error(x.message); } });
if (fs.existsSync(keep)) await e.login(H, fs.readFileSync(keep, 'utf8')); else { const pw = crypto.randomBytes(18).toString('base64url'); fs.writeFileSync(keep, pw, { mode: 0o600 }); try { await e.join(H, pw); } catch (x) { fs.rmSync(keep); throw x; } }
await e.ready; await e.topUp(); await accept(); console.log('ready as', H);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { await e.logout().catch(() => {}); process.exit(0); });
