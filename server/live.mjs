// "Something new in chat X" nudges. A nudge carries nothing the client trusts; it only means "fetch now".
import { q } from './db.mjs';
import { whoIs, fromUs, COOKIE } from './auth.mjs';
const sockets = new Map();            // user id -> Set(socket)
export function nudge(userIds, what) {
  const frame = JSON.stringify(what);
  for (const id of new Set(userIds)) for (const s of sockets.get(id) ?? []) if (s.readyState === 1) s.send(frame);
}
export async function nudgeChat(chatId, extra = [], t = 'chat') {
  const { rows } = await q('SELECT user_id FROM chat_members WHERE chat_id=$1', [chatId]);
  nudge([...rows.map((r) => r.user_id), ...extra], { t, id: chatId });
}
export function recheck(userIds) { for (const id of new Set(userIds)) for (const s of sockets.get(id) ?? []) s.recheck(); }
export async function liveRoutes(app) {
  app.get('/api/live', { websocket: true }, async (socket, req) => {
    if (!fromUs(req.headers.origin)) return socket.close(4403, 'forbidden');
    let gone = false, drop = () => { gone = true; };
    socket.on('close', () => drop()); socket.on('error', () => drop());
    let alive = true;
    socket.on('message', () => { alive = true; });       // the client's heartbeat; contents ignored
    const token = req.cookies[COOKIE];
    const me = await whoIs(token).catch(() => null);
    if (gone) return;
    if (!me) return socket.close(4401, 'signed out');
    let set = sockets.get(me.id);
    if (!set) sockets.set(me.id, set = new Set());
    if (set.size >= 12) return socket.close(4429, 'too many');
    set.add(socket);
    socket.recheck = async () => { const still = await whoIs(token).catch(() => me); if (!still) { drop(); socket.close(4401, 'signed out'); } };
    const t = setInterval(() => { if (!alive) { drop(); socket.terminate(); return; } alive = false; socket.recheck(); }, 70_000);
    drop = () => { clearInterval(t); set.delete(socket); if (!set.size) sockets.delete(me.id); };
    socket.send('{"t":"hi"}');
  });
}
