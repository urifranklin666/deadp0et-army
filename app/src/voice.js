// Voice messages. Recorded, packed as Opus and unpacked by our own code, so they sound the same on every phone.
import encoderUrl from 'opus-recorder/dist/encoderWorker.min.js?url'; import { loud } from './unpack.js'; import tapUrl from './tap.js?url';
export const LONGEST = 300;
const bars = (peaks, n = 48) => { const top = Math.max(.04, ...peaks); return Array.from({ length: n }, (_, i) => { const a = Math.floor(i * peaks.length / n), b = Math.max(a + 1, Math.floor((i + 1) * peaks.length / n)); return Math.round(Math.max(0, ...peaks.slice(a, b)) / top * 35).toString(36); }).join(''); };
/** Starts recording. `onLevel(0..1, seconds)` as it goes; `onCut()` if the microphone is taken away or it has run long enough. */
export async function record(onLevel, onCut) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw new Error('This browser can’t record sound.');
  const ctx = new (window.AudioContext ?? window.webkitAudioContext)(); ctx.resume().catch(() => {});          // in the tap itself, or iPhones keep it silent
  let stream, enc, node; const shut = () => { stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); node?.disconnect(); ctx.close().catch(() => {}); };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    await ctx.audioWorklet.addModule(tapUrl); enc = new Worker(encoderUrl);
    await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('Couldn’t start recording.')), 15000); enc.onerror = () => { clearTimeout(t); no(new Error('Couldn’t start recording.')); }; enc.onmessage = (e) => { if (e.data?.message === 'ready') { clearTimeout(t); ok(); } };
      enc.postMessage({ command: 'init', bufferLength: 2048, numberOfChannels: 1, originalSampleRate: ctx.sampleRate, encoderSampleRate: 48000, encoderApplication: 2048, encoderBitRate: 28000, encoderFrameSize: 20, resampleQuality: 5, maxFramesPerPage: 40 }); });
  } catch (e) { shut(); enc?.terminate(); throw e.name === 'NotAllowedError' ? new Error('The microphone is blocked. Allow it for this site in your browser’s settings.') : e.name === 'NotFoundError' ? new Error('No microphone found.') : e; }
  const pages = [], peaks = []; let n = 0, done, ended = false; const finished = new Promise((r) => { done = r; });
  enc.onmessage = (e) => { if (e.data?.message === 'page') pages.push(e.data.page); else if (e.data?.message === 'done') done(); }; enc.postMessage({ command: 'getHeaderPages' });
  node = new AudioWorkletNode(ctx, 'tap', { numberOfOutputs: 1 }); node.port.onmessage = (e) => { if (e.data === 'end') { enc.postMessage({ command: 'done' }); return; } const v = loud(e.data); peaks.push(v); n += 2048; enc.postMessage({ command: 'encode', buffers: [e.data] }, [e.data.buffer]); if (!ended) { onLevel(v, n / ctx.sampleRate); if (n / ctx.sampleRate >= LONGEST) onCut(); } };
  ctx.createMediaStreamSource(stream).connect(node); node.connect(ctx.destination);                              // it outputs silence; some browsers only run what is connected
  stream.getTracks().forEach((t) => { t.onended = () => onCut(); });
  for (let i = 0; !n && i < 50; i++) await new Promise((r) => setTimeout(r, 80));
  if (!n) { ended = true; shut(); enc.terminate(); throw new Error('No sound is coming from the microphone. Check it isn’t in use somewhere else.'); }
  return {
    async stop() { if (ended) return null; ended = true; const secs = n / ctx.sampleRate; node.port.postMessage('end'); await Promise.race([finished, new Promise((r) => setTimeout(r, 8000))]); shut(); enc.terminate(); if (secs < .6 || pages.length < 3) return null; return { blob: new Blob(pages, { type: 'audio/ogg' }), meta: { type: 'audio/ogg', d: Math.round(secs * 10) / 10, wave: bars(peaks) } }; },
    cancel() { ended = true; shut(); enc.terminate(); },
  };
}
