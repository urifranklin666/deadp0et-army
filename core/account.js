// Password and recovery code -> account key. The server sees neither, nor anything that could unlock the key.
import { argon2id } from 'hash-wasm';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { te, rand, b64, unb64, derive, seal, open, sha256, join, hex } from './bytes.js';
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';        // no I, L, O or U, so it can be read aloud and copied by hand
const STRETCH = { parallelism: 1, iterations: 3, memorySize: 65536, hashLength: 32, outputType: 'binary' };
const COMMON = /^(password|passw0rd|letmein|qwerty|iloveyou|welcome|deadp0et|deadpoet|admin|monkey|dragon|football|baseball|abc123|111111|123456)/i;

export function passwordProblem(pw, handle = '') {
  if (pw.length < 10) return 'Use at least 10 characters. A few random words work well.';
  if (new Set(pw.toLowerCase()).size < 5) return 'That’s too easy to guess. Mix it up a bit.';
  if (COMMON.test(pw) && pw.length < 18) return 'That starts with one of the most-guessed passwords.';
  if (handle && pw.toLowerCase().replace(/[^a-z]/g, '') === handle.replace(/[^a-z]/g, '')) return 'Don’t use your username as your password.';
  return /^\d+$/.test(pw) && pw.length < 16 ? 'Numbers alone are easy to guess. Add some words.' : null;
}
async function halves(password, salt) {
  const master = await argon2id({ password: te.encode(password.normalize('NFKC')), salt, ...STRETCH });
  return { auth: await derive(master, 'sign in'), wrap: await derive(master, 'unlock') };
}
const recHalves = async (raw) => ({ auth: await derive(raw, 'recovery sign in'), wrap: await derive(raw, 'recovery unlock') });
export function newRecoveryCode() {
  const raw = rand(20); let bits = 0n; for (const x of raw) bits = (bits << 8n) | BigInt(x);
  let s = ''; for (let i = 0; i < 32; i++) { s = ALPHA[Number(bits & 31n)] + s; bits >>= 5n; }
  return s.match(/.{4}/g).join('-');
}
export function readRecoveryCode(text) {
  const s = text.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/[^0-9A-Z]/g, '');
  if (s.length !== 32 || /U/.test(s)) return null;
  let bits = 0n; for (const c of s) bits = (bits << 5n) | BigInt(ALPHA.indexOf(c));
  const raw = new Uint8Array(20); for (let i = 19; i >= 0; i--) { raw[i] = Number(bits & 255n); bits >>= 8n; } return raw;
}
/** Everything needed to sign up. Returns what to send, and what to keep. */
export async function makeAccount(handle, password) {
  const salt = rand(16), accountKey = rand(32), code = newRecoveryCode();
  const [p, r, id] = await Promise.all([halves(password, salt), recHalves(readRecoveryCode(code)), identity(accountKey)]);
  return { code, accountKey, send: { handle, salt: b64(salt), auth: b64(p.auth), recAuth: b64(r.auth), accountPub: b64(id.publicKey),
    wrapped: b64(await seal(p.wrap, accountKey, `key:${handle}`)), recWrapped: b64(await seal(r.wrap, accountKey, `recovery:${handle}`)) } };
}
/** A fresh recovery code for an account you're signed in to. The old one stops working once the server takes this. */
export async function replaceRecovery(handle, accountKey) {
  const code = newRecoveryCode(), r = await recHalves(readRecoveryCode(code));
  return { code, send: { recAuth: b64(r.auth), recWrapped: b64(await seal(r.wrap, accountKey, `recovery:${handle}`)) } };
}
export async function signInHalves(password, saltB64) { return halves(password, unb64(saltB64)); }
export const unlock = (wrap, wrappedB64, handle) => open(wrap, unb64(wrappedB64), `key:${handle}`);
export async function recoveryHalves(code) { const raw = readRecoveryCode(code); return raw && recHalves(raw); }
export const unlockWithRecovery = (wrap, wrappedB64, handle) => open(wrap, unb64(wrappedB64), `recovery:${handle}`);
export async function newPassword(handle, password, accountKey) {
  const salt = rand(16), p = await halves(password, salt);
  return { salt: b64(salt), auth: b64(p.auth), wrapped: b64(await seal(p.wrap, accountKey, `key:${handle}`)) };
}
/** The account's own signing key (ML-DSA-87). It vouches for devices and is the same wherever you sign in. */
export async function identity(accountKey) { return ml_dsa87.keygen(await derive(accountKey, 'identity')); }
export async function solvePuzzle(puzzle, bits) {
  for (let n = 0; ; n++) {
    const h = await sha256(te.encode(`${puzzle}:${n}`)); let z = 0;
    for (const x of h) { if (x) { z += Math.clz32(x) - 24; break; } z += 8; }
    if (z >= bits) return n;
  }
}
/** The number two people compare. Same on both sides; changes if anyone stands between them. */
export async function safetyNumber(a, b) {
  const [x, y] = [a, b].sort((m, n) => (hex(m) < hex(n) ? -1 : 1));
  let h = join(te.encode('deadp0et safety number v1'), x, y); for (let i = 0; i < 2048; i++) h = await sha256(h);
  let n = 0n; for (const v of h) n = (n << 8n) | BigInt(v);
  return (n % 10n ** 40n).toString().padStart(40, '0').match(/.{5}/g).join(' ');
}
