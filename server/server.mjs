import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { migrate, pool } from './db.mjs';
import { authRoutes, fromUs, whoIs, COOKIE } from './auth.mjs';
import { peopleRoutes } from './people.mjs';
import { chatRoutes, prune } from './chats.mjs';
import { fileRoutes, dropUnfinished, dropStrays } from './files.mjs';
import { liveRoutes } from './live.mjs';
import { reportRoutes, sweepReports } from './reports.mjs';
import { startAdmin } from './admin.mjs';
// No request log: who asked for what, and from where, is never written down.
const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'warn' }, disableRequestLogging: true, trustProxy: 'loopback', bodyLimit: 256 * 1024, requestTimeout: 120_000, connectionTimeout: 130_000 });
await migrate();
await app.register(cookie);
await app.register(rateLimit, { max: Number(process.env.RATE_LIMIT) || 900, timeWindow: '1 minute' });   // counted in memory only
await app.register(websocket, { options: { maxPayload: 1024 } });
const PUBLIC = new Set(['/api/health', '/api/live', '/api/auth/puzzle', '/api/auth/salt', '/api/auth/join', '/api/auth/login', '/api/auth/recover', '/api/auth/door']);
app.addHook('onRequest', async (req, reply) => {
  if (!['GET', 'HEAD'].includes(req.method) && !fromUs(req.headers.origin)) return reply.code(403).send({ error: 'Wrong address.' });
  // Who's asking is settled before a single byte of the body is read, so strangers can't make us hold big uploads.
  const path = req.url.split('?')[0]; if (!PUBLIC.has(path)) { req.me = await whoIs(req.cookies[COOKIE]); if (!req.me) return reply.code(401).send({ error: 'Signed out.' }); }
});
app.addHook('onSend', async (_req, reply) => { reply.header('cache-control', 'no-store'); reply.header('x-content-type-options', 'nosniff'); });
app.setErrorHandler((err, _req, reply) => {
  if (['22P02', '22003', '23503'].includes(err.code)) return reply.code(400).send({ error: 'That didn’t work. Please try again.' });
  const s = err.statusCode ?? 500;
  if (s >= 500 && !err.expose) { app.log.error({ msg: String(err.message).slice(0, 200), at: err.stack?.split('\n')[1]?.trim().replace(/\(.*\//, '(') }); return reply.code(500).send({ error: 'Something broke on our side.' }); }
  return reply.code(s).send({ error: s === 429 && !err.expose ? 'Slow down a moment, then try again.' : err.message });
});
app.get('/api/health', async () => { await pool.query('SELECT 1'); return { ok: true }; });
for (const r of [authRoutes, peopleRoutes, chatRoutes, fileRoutes, liveRoutes, reportRoutes]) await app.register(r);
const sweep = setInterval(() => { prune().catch((e) => app.log.error(e.message)); dropUnfinished().catch((e) => app.log.error(e.message)); dropStrays().catch((e) => app.log.error(e.message)); sweepReports().catch((e) => app.log.error(e.message)); }, 5 * 60e3); sweep.unref();
const admin = process.env.ADMIN_ORIGIN ? await startAdmin(process.env.ADMIN_ORIGIN, Number(process.env.ADMIN_PORT || 8805)) : null;
let closing; const close = () => (closing ??= (async () => { clearInterval(sweep); await admin?.close(); await app.close(); await pool.end(); process.exit(0); })());
process.on('SIGTERM', close); process.on('SIGINT', close);
await app.listen({ port: Number(process.env.PORT || 8804), host: '127.0.0.1' });
