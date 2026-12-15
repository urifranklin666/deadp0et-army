// A real server on the test database, and as many separate "devices" as a test wants, all in one process.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { IDBFactory, IDBKeyRange, IDBRequest } from 'fake-indexeddb';
import WebSocket from 'ws';
import pg from 'pg';
Object.assign(globalThis, { IDBKeyRange, IDBRequest });
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const l of readFileSync(path.join(root, '.env'), 'utf8').split('\n')) { const i = l.indexOf('='); if (i > 0) process.env[l.slice(0, i)] ??= l.slice(i + 1); }
const DB = process.env.DATABASE_URL + '_test', PORT = Number(process.env.TEST_PORT || 8894), BASE = `http://127.0.0.1:${PORT}`; export const ORIGIN = `${process.env.TLS ? 'https' : 'http'}://localhost:5199`;
export const sql = new pg.Pool({ connectionString: DB }); export const MEDIA = path.join(root, 'tmp/test-media');
let child; process.on('exit', () => child?.kill('SIGKILL'));
export async function boot(env = {}) {
  await sql.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public'); rmSync(MEDIA, { recursive: true, force: true }); mkdirSync(MEDIA, { recursive: true });
  child = spawn(process.execPath, [path.join(root, 'server/server.mjs')], { env: { ...process.env, DATABASE_URL: DB, PORT, ORIGIN: `${ORIGIN},https://second.example`, MEDIA_DIR: MEDIA, PUZZLE_BITS: '4', AUTH_LIMIT: '100000', RATE_LIMIT: '1000000', NODE_NO_WARNINGS: '1', ...env }, stdio: 'inherit' });
  for (let i = 0; i < 100; i++) { if (await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)) return; await new Promise((r) => setTimeout(r, 60)); } throw new Error('server did not start');
}
export async function halt() { const done = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await done; await sql.end(); }
mkdirSync(path.join(root, 'tmp'), { recursive: true }); const file = path.join(root, 'tmp/core.test.mjs');
await build({ stdin: { contents: `export * from './engine.js'; export { api } from './api.js'; export { configure } from './api.js'; export { useStorage, db } from './db.js'; export * as files from './files.js'; export * as group from './group.js';`, resolveDir: path.join(root, 'core') }, bundle: true, format: 'esm', platform: 'node', outfile: file, logLevel: 'error', external: ['hash-wasm'] });
let n = 0;
export async function device({ storage = new IDBFactory(), jar = {} } = {}) {
  const m = await import(`${pathToFileURL(file)}?${n++}`); m.useStorage(storage);
  const net = { down: false, loseReplyTo: null, seen: [] };
  m.api.fetch = async (url, init = {}) => { if (net.down) throw new TypeError('down');
    const r = await fetch(url, { ...init, headers: { ...init.headers, origin: ORIGIN, cookie: jar.c ?? '' } }); net.seen.push([init.method, url.replace(BASE, ''), init.body]);
    const sc = r.headers.get('set-cookie'); if (sc) jar.c = sc.split(';')[0]; if (net.loseReplyTo?.(init.method, url, init.body)) { net.loseReplyTo = null; throw new TypeError('reply lost'); } return r; };
  m.configure(BASE); const e = new m.Engine(); e.hurry = true; e.socket = () => { const w = new WebSocket(BASE.replace('http', 'ws') + '/api/live', { headers: { origin: ORIGIN, cookie: jar.c ?? '' } }); w.on('error', () => {}); return w; };
  return Object.assign(e, { net, m, storage, jar, crash: async () => { e.stop(); return device({ storage, jar }); } });
}
export async function until(fn, what, ms = 8000) { const t = Date.now(); let last; while (Date.now() - t < ms) { try { last = await fn(); if (last) return last; } catch (e) { last = e; } await new Promise((r) => setTimeout(r, 25)); } throw new Error(`never happened: ${what}${last instanceof Error ? ` (${last.message})` : ''}`); }
export const texts = (c) => c.view.list.filter((m) => !m.sys).map((m) => (m.deleted ? '[deleted]' : m.text));
export const PW = 'several random words here';
export async function person(handle) { const e = await device(); e.code = await e.join(handle, PW); await e.ready; await e.topUp(); return e; }
export async function befriend(a, b) { await a.ask(b.me.handle); await b.person(a.me.handle, 'accept'); await a.refreshPeople(); }
export const shared = (e, c) => until(() => { const x = e.chats.get(c.id); return x?.ready && x; }, `${e.me?.handle} gets the chat`);
