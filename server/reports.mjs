// Reports. The person reporting hands over messages they could already read, with the keys to any files in them.
// We can't see anything else. It all sits in MEDIA_DIR/held, which is never backed up, until the report is cleared away.
import { mkdir, writeFile, readFile, readdir, link, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { q, one, fail, isId } from './db.mjs';
import { signedIn } from './auth.mjs';
import { DIR, dirOf } from './files.mjs';
const heldDir = (id) => path.join(DIR, 'held', id);
export const REASONS = ['child', 'threat', 'sexual', 'harass', 'spam', 'other'];
const text = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');
const num = (n, max) => (Number.isFinite(n) && n >= 0 && n <= max ? n : undefined);
export async function reportRoutes(app) {
  app.post('/api/reports', { preHandler: signedIn, bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: Number(process.env.AUTH_LIMIT) || 10, timeWindow: '1 hour' } } }, async (req) => {
    const b = req.body ?? {}, about = await one('SELECT id, handle FROM users WHERE handle=$1', [String(b.about ?? '')]);
    if (!about || about.id === req.me.id) throw fail(404, 'Nobody has that username.');
    if (!REASONS.includes(b.reason)) throw fail(400, 'Choose what’s wrong.');
    const mine = await one(`SELECT count(*)::int n, coalesce(sum(bytes),0)::float8 b FROM reports WHERE by_=$1 AND at > now() - interval '1 day'`, [req.me.handle]);
    if (mine.n >= 20 || mine.b > 1024 ** 3) throw fail(429, 'You’ve sent a lot of reports today. Try again tomorrow.');
    const shared = isId(b.chat) && await one('SELECT 1 x FROM chat_members WHERE chat_id=$1 AND user_id=$2', [b.chat, req.me.id]);
    const id = crypto.randomBytes(16).toString('hex'), dir = heldDir(id), items = []; let bytes = 0;
    await mkdir(dir, { recursive: true });
    for (const m of (Array.isArray(b.messages) ? b.messages : []).slice(0, 50)) {
      const files = [];
      for (const f of (Array.isArray(m?.files) ? m.files : []).slice(0, 10)) {
        // Only files this person really sent to a chat the reporter is in. That much we can check; the words are the reporter's account.
        const row = shared && isId(f?.id) && await one('SELECT * FROM files WHERE id=$1 AND chat_id=$2 AND user_id=$3 AND done', [f.id, b.chat, about.id]);
        if (!row) { files.push({ gone: true }); continue; }
        if (bytes + Number(row.bytes) > 600 * 1024 ** 2) { files.push({ gone: true }); continue; }
        if (!files.some((x) => x.id === f.id) && !items.some((i) => i.files.some((x) => x.id === f.id))) { await mkdir(path.join(dir, f.id)); let ok = true;
          for (let n = 0; n < row.pieces; n++) await link(path.join(dirOf(f.id), String(n)), path.join(dir, f.id, String(n))).catch(() => { ok = false; });   // a second name for the same bytes: free, and outlives the first
          if (!ok) { await rm(path.join(dir, f.id), { recursive: true, force: true }); files.push({ gone: true }); continue; } bytes += Number(row.bytes); }
        files.push({ id: f.id, k: text(f.k, 60), n: row.pieces, size: num(f.size, 3e8), type: text(f.type, 40), w: num(f.w, 2e4), h: num(f.h, 2e4) });
      }
      items.push({ at: text(m?.at, 40), text: text(m?.text, 20000), files });
    }
    await writeFile(path.join(dir, 'report.json'), JSON.stringify({ note: text(b.note, 2000), group: b.group === true, messages: items, bytes }));
    await q('INSERT INTO reports(id,about,by_,reason,bytes) VALUES ($1,$2,(SELECT handle FROM users WHERE id=$3),$4,$5)', [id, about.handle, req.me.id, b.reason, bytes]);
    return { ok: true };
  });
}
export const readReport = async (id) => JSON.parse(await readFile(path.join(heldDir(id), 'report.json'), 'utf8').catch(() => '{"messages":[],"missing":true}'));
export const heldPiece = (id, file, n) => createReadStream(path.join(heldDir(id), file, String(n)));
export async function eraseReport(id) { await rm(heldDir(id), { recursive: true, force: true }); await q('DELETE FROM reports WHERE id=$1', [id]); }
export async function sweepReports() {
  for (const r of (await q(`SELECT id FROM reports WHERE closed_at IS NOT NULL AND closed_at < now() - CASE WHEN keep THEN interval '1 year' ELSE interval '30 days' END`)).rows) await eraseReport(r.id);
  const known = new Set((await q('SELECT id FROM reports')).rows.map((r) => r.id));                // a crash between the disk and the database
  for (const d of await readdir(path.join(DIR, 'held')).catch(() => [])) { if (known.has(d)) continue; const p = path.join(DIR, 'held', d), s = await stat(p).catch(() => null); if (s && Date.now() - s.mtimeMs > 3600e3) await rm(p, { recursive: true, force: true }); }
}
