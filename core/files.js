// Photos and other files: prepared, sealed in pieces on this device, then uploaded. The key travels inside the message.
import { api } from './api.js';
import { b64, unb64, rand, te } from './bytes.js';
export const PIECE = 4 * 1024 * 1024, MAX = 200 * 1024 * 1024;
const nonce = (n) => { const iv = new Uint8Array(12); new DataView(iv.buffer).setUint32(8, n); return iv; };        // safe: every file has its own key
const key = (raw, use) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [use]);
export async function sendFile(blob, chat, onProgress = () => {}) {
  if (blob.size > MAX) throw new Error('Files can be up to 200 MB.');
  const pieces = Math.ceil(blob.size / PIECE), raw = rand(32), k = await key(raw, 'encrypt'); const { id } = await api.post('/api/files', { bytes: blob.size + 16 * pieces, chat });
  const put = async (n) => { const plain = new Uint8Array(await blob.slice(n * PIECE, (n + 1) * PIECE).arrayBuffer()); const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce(n), additionalData: te.encode(`${n}/${pieces}`) }, k, plain));
    for (let i = 0; ; i++) { try { await api.putRaw(`/api/files/${id}/${n}`, body); return; } catch (e) { if (i > 5 || (e.status && e.status !== 429)) throw e; await new Promise((r) => setTimeout(r, 600 * 2 ** i)); } } };
  for (let n = 0; n < pieces; n++) { await put(n); onProgress((n + 1) / pieces); }
  const { missing } = await api.post(`/api/files/${id}/done`); for (const n of missing) await put(n); if (missing.length) await api.post(`/api/files/${id}/done`);
  return { id, k: b64(raw), n: pieces, size: blob.size };
}
export async function getFile(f, onProgress = () => {}, get = (n) => api.get(`/api/files/${f.id}/${n}`)) {
  const k = await key(unb64(f.k), 'decrypt'), parts = [];
  for (let n = 0; n < f.n; n++) { const u = await get(n); parts.push(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce(n), additionalData: te.encode(`${n}/${f.n}`) }, k, u)); onProgress((n + 1) / f.n); }
  return new Blob(parts, { type: /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm)|audio\/(ogg|mp4|webm))$/.test(f.type) ? f.type : 'application/octet-stream' });
}
export const dropFile = (id) => api.del(`/api/files/${id}`);
/** Redraw a photo before it leaves: smaller, and without the place and camera it was taken with. */
export async function preparePhoto(file) {
  let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('This browser can’t open that picture. Try a JPEG or PNG.'); }
  const draw = (edge) => { const s = Math.min(1, edge / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * s)); c.height = Math.max(1, Math.round(bmp.height * s)); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height); return c; };
  const c = draw(2560), clear = file.type === 'image/png' || file.type === 'image/webp'; const enc = (t, q) => new Promise((r) => c.toBlob(r, t, q));
  let blob = await enc('image/webp', .86); if (blob?.type !== 'image/webp') blob = clear && file.size < 3e6 ? await enc('image/png') : await enc('image/jpeg', .86);
  const out = { blob, meta: { type: blob.type, w: c.width, h: c.height, th: draw(20).toDataURL('image/jpeg', .5) } }; bmp.close(); return out;
}
