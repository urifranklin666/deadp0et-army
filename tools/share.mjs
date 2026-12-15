// node tools/share.mjs: serves the project, draws tools/share.html with the red light part-way through, and saves app/public/share.jpg (1200x630)
import { createServer } from 'node:http'; import { readFile } from 'node:fs/promises'; import path from 'node:path';
import { launch } from '../test/stage.mjs';
const root = path.resolve(import.meta.dirname, '..'), types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
const srv = createServer(async (q, r) => { const f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!f.startsWith(root)) return r.writeHead(403).end();
  try { const b = await readFile(f); r.writeHead(200, { 'content-type': types[f.split('.').pop()] ?? 'application/octet-stream' }).end(b); } catch { r.writeHead(404).end(); } }).listen(0, '127.0.0.1');
await new Promise((ok) => srv.on('listening', ok));
const b = await launch(), p = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
p.on('pageerror', (e) => console.log('error', e.message));
const url = `http://127.0.0.1:${srv.address().port}/tools/share.html`;
for (const ms of [850]) {
  await p.goto(url); await p.evaluate(() => document.fonts.ready); await p.waitForFunction(() => window.cloth);
  await p.evaluate(() => cloth.shine(960, 180)); await p.waitForTimeout(1200);
  await p.evaluate(() => { cloth.sent(940); setTimeout(() => cloth.run(1, 205, -1500, .8), 250); });
  await p.waitForTimeout(ms); await p.screenshot({ path: path.join(root, 'app/public/share.jpg'), type: 'jpeg', quality: 88 });
}
await b.close(); srv.close();
