import pg from 'pg';
import { readFileSync } from 'node:fs';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 12, connectionTimeoutMillis: 8000, statement_timeout: 15000, idle_in_transaction_session_timeout: 20000 });
export const q = (text, params) => pool.query(text, params);
export const one = async (text, params) => (await pool.query(text, params)).rows[0] ?? null;
export async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const out = await fn(c); await c.query('COMMIT'); return out; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
export const migrate = () => pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
export const fail = (status, message) => Object.assign(new Error(message), { statusCode: status, expose: true });
export const b64 = (b) => Buffer.from(b).toString('base64');
export const bytes = (s, max, what = 'value') => {
  if (typeof s !== 'string' || s.length > max * 1.4 + 4) throw fail(400, `bad ${what}`);
  const b = Buffer.from(s, 'base64');
  if (!b.length || b.length > max) throw fail(400, `bad ${what}`);
  return b;
};
/** How much one account may write in a day, across messages, history and notes. Counted in memory only. */
const spent = new Map(); let day = new Date().toDateString(); const DAILY = Number(process.env.DAILY_BYTES) || 1024 ** 3;
export function spend(user, n) { const d = new Date().toDateString(); if (d !== day) { spent.clear(); day = d; } const t = (spent.get(user) ?? 0) + n; if (t > DAILY) throw fail(429, 'You’ve sent a great deal today. Try again tomorrow.'); spent.set(user, t); }
export const isUuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
export const isId = (s) => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
