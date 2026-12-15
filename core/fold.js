// Turn a chat's events into what you see. Same events, same screen, on every device.
export const EMOJI = ['❤️', '😂', '👍', '🔥', '😮', '😢'];
const str = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');
const okFile = (f) => f && /^[0-9a-f]{32}$/.test(f.id) && typeof f.k === 'string' && Number.isSafeInteger(f.size) && Number.isInteger(f.n);
/** What a decrypted message may contain. Anything else, or anything odd in shape, is dropped as unreadable.
 *  Builds a fresh object, so nothing deep or strange travels further. */
const S = (v, n) => (typeof v === 'string' && v.length <= n ? v : undefined), I = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(v) && v >= 0 && v <= max ? v : undefined), N = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);
const TYPES = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|webm)|audio\/ogg)$/;
const file = (f) => { if (!f || typeof f !== 'object' || Array.isArray(f) || !/^[0-9a-f]{32}$/.test(S(f.id, 32) ?? '') || !/^[A-Za-z0-9+/]{43}=$/.test(S(f.k, 44) ?? '') || !I(f.n, 60) || I(f.size, 210e6) === undefined) return null;
  const type = S(f.type, 40), th = S(f.th, 20100), wave = S(f.wave, 64);
  return { id: f.id, k: f.k, n: f.n, size: f.size, type: type && TYPES.test(type) ? type : 'image/webp', w: I(f.w, 20000), h: I(f.h, 20000), d: N(f.d, 7200), th: th && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(th) ? th : undefined, wave: wave && /^[0-9a-z]+$/.test(wave) ? wave : undefined }; };
export function clean(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null; const c = /^[0-9a-f]{18}$/.test(S(b.c, 18) ?? '') ? b.c : undefined;
  if (b.t === 'm') { const files = Array.isArray(b.f) ? b.f.slice(0, 10).map(file) : []; if (files.includes(null) || (b.f !== undefined && !Array.isArray(b.f))) return null; const text = S(b.b, 20000) ?? '';
    if (!text && !files.length) return null; const ids = files.map((f) => f.id); if (new Set(ids).size !== ids.length) return null; return { t: 'm', c, b: text, ...(files.length ? { f: files } : {}), ...(I(b.r) !== undefined ? { r: b.r } : {}) }; }
  if (b.t === 'r') return I(b.s) !== undefined && EMOJI.includes(b.e) ? { t: 'r', s: b.s, e: b.e, on: b.on !== false } : null;
  if (b.t === 'e') return I(b.s) !== undefined && S(b.b, 20000) !== undefined ? { t: 'e', s: b.s, b: b.b } : null;
  if (b.t === 'd') return I(b.s) !== undefined ? { t: 'd', s: b.s } : null;
  if (b.t === 'n') { const name = S(b.name, 60); if (name === undefined) return null; const pic = b.pic === null ? null : S(b.pic, 40000); return { t: 'n', name, ...(pic !== undefined && (pic === null || pic.startsWith('data:image/jpeg;base64,')) ? { pic } : {}), quiet: b.quiet === true }; }
  return null;                                                                       // includes 'sys', 'gap' and 'lost': only this device writes those
}
export const kindOf = (f) => (typeof f.type !== 'string' ? 'photo' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'voice' : 'photo');
/** "Photo", "3 videos", "4 photos and videos": for lists, quotes and labels. */
export function what(files) { const k = new Set(files.map(kindOf)), n = files.length; if (k.size > 1) return `${n} photos and videos`; return n > 1 ? `${n} ${k.has('video') ? 'videos' : k.has('voice') ? 'voice messages' : 'photos'}` : k.has('video') ? 'Video' : k.has('voice') ? 'Voice message' : 'Photo'; }
export function fold(events, outbox, me) {
  const by = new Map(), list = []; let name = null, pic = null, metaSeq = 0;
  const add = (m) => { by.set(m.seq, m); list.push(m); };
  const step = (e, pending) => {
    const b = e.b ?? {}, who = e.u;
    if (b.t === 'm') {
      const text = str(b.b, 20000), files = (Array.isArray(b.f) ? b.f : []).filter(okFile).slice(0, 10);
      if (!text && !files.length) return;
      add({ seq: e.seq, cid: b.c, from: who, mine: who === me, at: e.at, text, files, re: Number.isInteger(b.r) ? b.r : null, reactions: {}, pending: !!pending, failed: e.failed ?? null });
    } else if (b.t === 'r') { const m = by.get(b.s); if (!m || m.deleted || !EMOJI.includes(b.e)) return;
      const s = new Set(m.reactions[b.e]); b.on === false ? s.delete(who) : s.add(who); if (s.size) m.reactions[b.e] = [...s]; else delete m.reactions[b.e];
    } else if (b.t === 'e') { const m = by.get(b.s); if (m && m.from === who && !m.deleted && str(b.b, 20000).trim()) { m.text = str(b.b, 20000); m.edited = true; }
    } else if (b.t === 'd') { const m = by.get(b.s); if (m && m.from === who) { m.deleted = true; m.text = ''; m.files = []; m.reactions = {}; }
    } else if (b.t === 'n') { name = str(b.name, 60).trim() || name; pic = b.pic === undefined ? pic : str(b.pic, 40000) || null; metaSeq = e.seq; if (!b.quiet) add({ seq: e.seq, at: e.at, sys: 'named', from: who, name });
    } else if (b.t === 'sys') { if (b.added?.length) add({ seq: e.seq, at: e.at, sys: 'added', from: who, who: b.added }); if (b.removed?.length) add({ seq: e.seq + .1, at: e.at, sys: 'removed', from: who, who: b.removed });
    } else if (b.t === 'gap') add({ seq: e.seq, at: e.at, sys: 'gap' });
    else if (b.t === 'lost') { if (list.at(-1)?.sys === 'lost') list.at(-1).n++; else add({ seq: e.seq, at: e.at, sys: 'lost', n: 1 }); }
  };
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) step(e);
  outbox.forEach((o, i) => step({ seq: 1e15 + i, at: o.at, u: me, b: o.b, failed: o.failed }, true));
  return { list, name, pic, metaSeq };
}
