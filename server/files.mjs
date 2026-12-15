// Sealed pieces on disk. Names are random; contents are noise without the key, which travels inside the message.
import { mkdir, writeFile, rm, stat, rename } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, one, tx, fail, isId } from './db.mjs';
import { withDevice, signedIn } from './auth.mjs';
export const DIR = process.env.MEDIA_DIR || './tmp/media';
const PIECE = 4 * 1024 * 1024 + 16, MAX_FILE = 200 * 1024 * 1024, PER_PERSON = 2 * 1024 ** 3, TOTAL = Number(process.env.MEDIA_TOTAL) || 400 * 1024 ** 3;
export const dirOf = (id) => path.join(DIR, id.slice(0, 2), id);
const visible = async (me, id) => {
  if (!isId(id)) throw fail(400, 'bad file');
  const f = await one('SELECT f.* FROM files f JOIN chat_members m ON m.chat_id=f.chat_id AND m.user_id=$2 WHERE f.id=$1', [id, me]);
  if (!f) throw fail(404, 'This file is gone.'); return f;
};
export async function fileRoutes(app) {
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: PIECE }, (_r, body, done) => done(null, body));
  app.post('/api/files', { preHandler: withDevice }, async (req) => {
    const size = Math.floor(Number(req.body?.bytes)), pieces = Math.ceil(size / PIECE), chat = req.body?.chat;
    if (!(size > 0)) throw fail(400, 'bad size');
    if (size > MAX_FILE + 1024) throw fail(413, 'Files can be up to 200 MB.');
    if (!isId(chat) || !(await one('SELECT 1 x FROM chat_members WHERE chat_id=$1 AND user_id=$2', [chat, req.me.id]))) throw fail(404, 'You’re not in this chat.');
    const id = crypto.randomBytes(16).toString('hex');
    await tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(4242)');                                  // one at a time, so the total can't be overshot
      const t = (await c.query('SELECT (SELECT coalesce(sum(used_bytes),0) FROM users) + (SELECT coalesce(sum(bytes),0) FROM reports) AS n')).rows[0];
      if (Number(t.n) + size > TOTAL) throw fail(507, 'deadp0et is full right now. Try again later.');
      const open = (await c.query('SELECT coalesce(sum(bytes),0) AS n FROM files WHERE user_id=$1 AND NOT done', [req.me.id])).rows[0];
      if (Number(open.n) + size > 400 * 1024 * 1024) throw fail(429, 'Finish sending what you’ve started first.');
      const r = await c.query('UPDATE users SET used_bytes=used_bytes+$2 WHERE id=$1 AND used_bytes+$2<=$3', [req.me.id, size, PER_PERSON]);
      if (!r.rowCount) throw fail(507, 'You’ve used your 2 GB. Delete some photos or videos you’ve sent to make room.');
      await c.query('INSERT INTO files(id,user_id,chat_id,bytes,pieces) VALUES ($1,$2,$3,$4,$5)', [id, req.me.id, chat, size, pieces]);
    });
    await mkdir(dirOf(id), { recursive: true });
    return { id, pieces };
  });
  app.put('/api/files/:id/:n', { preHandler: withDevice, bodyLimit: PIECE, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const f = await one('SELECT * FROM files WHERE id=$1 AND user_id=$2', [isId(req.params.id) ? req.params.id : '', req.me.id]), n = Number(req.params.n);
    if (!f || f.done) throw fail(404, 'This file is gone.');
    const want = n === f.pieces - 1 ? Number(f.bytes) - n * PIECE : PIECE;
    if (!Number.isInteger(n) || n < 0 || n >= f.pieces || !Buffer.isBuffer(req.body) || req.body.length !== want) throw fail(400, 'bad piece');
    const to = path.join(dirOf(f.id), String(n)); await writeFile(`${to}.part`, req.body); await rename(`${to}.part`, to);
    return { ok: true };
  });
  app.post('/api/files/:id/done', { preHandler: withDevice }, async (req) => {
    const f = await one('SELECT * FROM files WHERE id=$1 AND user_id=$2', [isId(req.params.id) ? req.params.id : '', req.me.id]); if (!f) throw fail(404, 'This file is gone.');
    const missing = []; for (let n = 0; n < f.pieces; n++) if (!(await stat(path.join(dirOf(f.id), String(n))).catch(() => null))) missing.push(n);
    if (!missing.length) await q('UPDATE files SET done=true WHERE id=$1', [f.id]);
    return { missing };
  });
  app.get('/api/files/:id/:n', { preHandler: signedIn, config: { rateLimit: { max: 1200, timeWindow: '1 minute' } } }, async (req, reply) => {
    const f = await visible(req.me.id, req.params.id), n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 0 || n >= f.pieces) throw fail(400, 'bad piece');
    const p = path.join(dirOf(f.id), String(n)), s = await stat(p).catch(() => null); if (!s) throw fail(404, 'This file is gone.');
    return reply.type('application/octet-stream').header('content-length', s.size).send(createReadStream(p));
  });
  app.delete('/api/files/:id', { preHandler: signedIn }, async (req) => {
    const { rows } = await q('SELECT * FROM files WHERE id=$1 AND user_id=$2', [isId(req.params.id) ? req.params.id : '', req.me.id]);
    await dropFiles(rows); return { ok: true };
  });
}
export async function dropFiles(rows) {
  for (const f of rows) {
    await rm(dirOf(f.id), { recursive: true, force: true });
    await tx(async (c) => { const r = await c.query('DELETE FROM files WHERE id=$1 RETURNING user_id, bytes', [f.id]);
      if (r.rowCount) await c.query('UPDATE users SET used_bytes=greatest(0, used_bytes-$2) WHERE id=$1', [r.rows[0].user_id, r.rows[0].bytes]); });
  }
}
export const deleteFilesOf = async (userId) => dropFiles((await q('SELECT * FROM files WHERE user_id=$1', [userId])).rows);
export const dropChatFiles = async (chat) => dropFiles((await q('SELECT * FROM files WHERE chat_id=$1', [chat])).rows);
export const dropUnfinished = async () => dropFiles((await q(`SELECT * FROM files WHERE NOT done AND at < now() - interval '1 hour'`)).rows);
/** Folders on disk that no file row knows about: left by a crash between the disk and the database. */
export async function dropStrays() { const { readdir } = await import('node:fs/promises'); const known = new Set((await q('SELECT id FROM files')).rows.map((r) => r.id));
  for (const top of await readdir(DIR).catch(() => [])) { if (!/^[0-9a-f]{2}$/.test(top)) continue; for (const id of await readdir(path.join(DIR, top)).catch(() => [])) { if (known.has(id)) continue; const s = await stat(path.join(DIR, top, id)).catch(() => null); if (s && Date.now() - s.mtimeMs > 6 * 3600e3) await rm(path.join(DIR, top, id), { recursive: true, force: true }); } } }
