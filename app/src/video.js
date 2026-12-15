// Videos are repacked on this device before they're sealed: the picture and the sound move to a new file, and everything else
// (place, phone, date, other tracks) stays behind. Big ones, and kinds other phones can't play, are converted when this browser can.
import { Input, Output, Conversion, BlobSource, BufferTarget, Mp4OutputFormat, WebMOutputFormat, CanvasSink, Quality, MP4, QTFF, WEBM, MATROSKA, canEncodeVideo, canEncodeAudio } from 'mediabunny';
const MB = 1024 * 1024, ROOM = 192 * MB, EDGE = 1280;
export async function prepareVideo(file, onProgress = () => {}, signal) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] });
  try {
    if (!(await input.canRead().catch(() => false))) throw new Error('This browser can’t open that video. Try an MP4.');
    const v = await input.getPrimaryVideoTrack(), a = await input.getPrimaryAudioTrack(); if (!v || !(await v.getCodec())) throw new Error('There’s no picture in that video that this browser understands.');
    const d = await input.computeDuration(), codec = await v.getCodec(), w = await v.getDisplayWidth(), h = await v.getDisplayHeight(), rate = file.size * 8 / Math.max(.5, d), long = Math.max(w, h);
    const heavy = file.size > ROOM || long > 1920 || (rate > 7e6 && file.size > 12 * MB), foreign = codec !== 'avc'; let warn = null;
    const s = Math.min(1, EDGE / long), W = Math.max(2, Math.round(w * s / 2) * 2), H = Math.max(2, Math.round(h * s / 2) * 2), bits = Math.min(3.2e6, ROOM * 8 * .9 / d - 128e3);
    let turn = (heavy || foreign) && bits > 350e3 && (await v.canDecode().catch(() => false)) && (await canEncodeVideo('avc', { width: W, height: H, quality: new Quality(bits) }).catch(() => false));
    const web = !turn && ['vp8', 'vp9'].includes(codec);
    if (!turn) { if (file.size > 200 * MB) throw new Error(bits <= 350e3 ? 'That video is too long to send. Trim it first.' : 'Videos can be up to 200 MB, and this browser can’t shrink that one.'); if (['hevc', 'av1'].includes(codec)) warn = 'Some phones and browsers won’t be able to play this one.'; }
    const aac = a && await canEncodeAudio('aac').catch(() => false), keep = web ? ['opus', 'vorbis'] : ['aac', 'mp3', 'opus'], sound = a && await a.getCodec();
    const out = new Output({ format: web ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const job = await Conversion.init({ input, output: out, tracks: 'primary', showWarnings: false, tags: {}, video: turn ? { codec: 'avc', width: W, height: H, fit: 'contain', quality: new Quality(bits), forceTranscode: true } : {}, audio: !a ? { discard: true } : keep.includes(sound) ? {} : web || !aac ? { codec: 'opus' } : { codec: 'aac', quality: new Quality(128e3) } });
    if (!job.isValid || !job.utilizedTracks.some((t) => t.isVideoTrack())) throw new Error('This browser can’t prepare that video. Try an MP4.');
    if (a && !job.utilizedTracks.some((t) => t.isAudioTrack())) warn = 'This browser can’t carry the sound over, so it will be silent.';
    const stop = () => job.cancel().catch(() => {}); signal?.addEventListener('abort', stop); if (signal?.aborted) throw new Error('stopped');
    job.onProgress = onProgress; await job.execute();
    const blob = new Blob([out.target.buffer], { type: web ? 'video/webm' : 'video/mp4' }); if (blob.size > 200 * MB) throw new Error('That video is too big to send. Trim it first.');
    return { blob, warn, meta: { type: blob.type, w: turn ? W : w, h: turn ? H : h, d: Math.round(d * 10) / 10, th: await poster(v, blob, d) } };
  } finally { input.dispose(); }
}
const shrink = (c) => { for (const q of [.6, .45, .3]) { const u = c.toDataURL('image/jpeg', q); if (u.length < 20000) return u; } return undefined; };
/** A small still for the chat, so nobody has to fetch the whole thing to see what it is. */
async function poster(track, blob, d) {
  const at = Math.min(1, d / 4);
  try { if (await track.canDecode()) { const r = await new CanvasSink(track, { width: 320 }).getCanvas((await track.getFirstTimestamp()) + at); if (r) { const c = document.createElement('canvas'); c.width = r.canvas.width; c.height = r.canvas.height; c.getContext('2d').drawImage(r.canvas, 0, 0); return shrink(c); } } } catch { /* try the player instead */ }
  const v = document.createElement('video'), u = URL.createObjectURL(blob); v.muted = v.playsInline = true; v.preload = 'auto';
  try { await new Promise((ok, no) => { setTimeout(no, 5000); v.onerror = no; v.onseeked = ok; v.onloadeddata = () => { v.currentTime = at; }; v.src = u; }); if (!v.videoWidth) return undefined; const c = document.createElement('canvas'); c.width = 320; c.height = Math.round(320 * v.videoHeight / v.videoWidth); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); return shrink(c); }
  catch { return undefined; } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(u); }
}
