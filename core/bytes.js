export const te = new TextEncoder(), td = new TextDecoder();
export const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
export const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
export const unb64 = (s) => { const b = atob(s), o = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i); return o; };
export const hex = (u) => Array.from(u, (x) => x.toString(16).padStart(2, '0')).join('');
export const unhex = (s) => new Uint8Array(s.match(/../g).map((x) => parseInt(x, 16)));
export const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; };
export const join = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
export const uuid = () => { const r = rand(16); r[6] = (r[6] & 15) | 64; r[8] = (r[8] & 63) | 128; const h = hex(r); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
export const sha256 = async (u) => new Uint8Array(await crypto.subtle.digest('SHA-256', u));
export async function derive(key, label, n = 32) {
  const k = await crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-512', salt: te.encode('deadp0et'), info: te.encode(label) }, k, n * 8));
}
// AES-256-GCM with a fresh random nonce in front. 256-bit symmetric keys are already out of a quantum computer's reach.
export async function seal(key, plain, about) {
  const iv = rand(12), k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  return join(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(about) }, k, plain)));
}
export async function open(key, sealed, about) {
  const k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(0, 12), additionalData: te.encode(about) }, k, sealed.subarray(12)));
}
/** Pad to the next size step, so lengths say less. */
export const pad = (u) => { const steps = [256, 1024, 4096, 16384, 65536, 200000], n = steps.find((s) => s >= u.length + 4) ?? u.length + 4, o = new Uint8Array(n); new DataView(o.buffer).setUint32(0, u.length); o.set(u, 4); return o; };
export const unpad = (u) => { const n = new DataView(u.buffer, u.byteOffset, u.byteLength).getUint32(0); if (n > u.length - 4) throw new Error('bad length'); return u.subarray(4, 4 + n); };
