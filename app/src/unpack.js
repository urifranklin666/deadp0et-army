export const loud = (x) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.min(1, Math.sqrt(s / x.length) * 4.5); };
/** Opus back to plain sound, as a WAV the ordinary player can handle: pausing, seeking, speed and the mute switch all behave. */
export async function unpack(blob) {
  const { OggOpusDecoder } = await import('ogg-opus-decoder'); const d = new OggOpusDecoder(); await d.ready;
  try { if (blob.size > 4e6) throw new Error('too big'); const u = new Uint8Array(await blob.arrayBuffer()), parts = [], r = 48000, most = r * 330; let n = 0;
    // a few bytes of Opus can claim hours of sound: decode in slices and stop past five and a half minutes
    for (let i = 0; i < u.length; i += 16384) { const o = await d.decode(u.subarray(i, i + 16384)); if (o.samplesDecoded) { parts.push(o.channelData[0].slice(0, o.samplesDecoded)); n += o.samplesDecoded; } if (n > most) throw new Error('too long'); }
    const o = await d.flush(); if (o.samplesDecoded) { parts.push(o.channelData[0].slice(0, o.samplesDecoded)); n += o.samplesDecoded; } if (!n || n > most) throw new Error('empty or too long');
    const x = new Float32Array(n); let at = 0; for (const p of parts) { x.set(p, at); at += p.length; } const b = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, s) => { for (let i = 0; i < 4; i++) b.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, r, true); b.setUint32(28, r * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
    const step = Math.round(r / 30), env = []; for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true); for (let i = 0; i < n; i += step) env.push(loud(x.subarray(i, Math.min(n, i + step))));
    return { blob: new Blob([b.buffer], { type: 'audio/wav' }), env, d: n / r };
  } finally { d.free(); }
}
