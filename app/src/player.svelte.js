// One voice at a time, and the cloth moves with it.
import { getFile } from 'core/files.js'; import { unpack } from './unpack.js'; import { cloth, say } from './store.svelte.js';
export const play = $state({ id: null, on: false, busy: false, t: 0, d: 0, rate: 1 });
const el = new Audio(); el.preload = 'auto'; let env = [], url = null, raf = 0; const kept = new Map();
const beat = () => { raf = 0; play.t = el.currentTime; if (el.paused) { cloth.voice(0); return; } const v = env[Math.floor(el.currentTime * 30)] ?? 0; cloth.voice(v); cloth.speak(v); raf = requestAnimationFrame(beat); };
el.onplay = () => { play.on = true; raf ||= requestAnimationFrame(beat); }; el.onpause = () => { play.on = false; cloth.voice(0); }; el.onended = () => { play.on = false; play.t = 0; el.currentTime = 0; cloth.voice(0); };
export async function toggle(f) {
  if (play.id === f.id) { if (play.busy) return; if (el.paused) await el.play().catch(() => {}); else el.pause(); return; }
  hush(); play.id = f.id; play.busy = true; play.t = 0; play.d = f.d || 0;
  try { let s = kept.get(f.id); if (!s) { s = await unpack(await getFile(f)); kept.set(f.id, s); if (kept.size > 8) kept.delete(kept.keys().next().value); } if (play.id !== f.id) return;
    url = URL.createObjectURL(s.blob); env = s.env; play.d = s.d; el.src = url; el.playbackRate = play.rate; play.busy = false;
    await el.play().catch((e) => { if (e.name === 'NotAllowedError') say('Ready. Tap play again.'); }); }                // some phones forget the tap while it loads
  catch (e) { console.warn(e); if (play.id === f.id) { play.id = null; play.busy = false; } say(e.status ? 'This voice message is gone.' : 'Couldn’t play that voice message.', true); }
}
export function seek(t) { el.currentTime = t; play.t = t; }
export function faster() { play.rate = play.rate === 1 ? 1.5 : play.rate === 1.5 ? 2 : 1; el.playbackRate = play.rate; }
export function hush() { el.pause(); if (url) { URL.revokeObjectURL(url); url = null; } play.id = null; play.on = play.busy = false; }
