// The group log: ordered, sealed entries. The server keeps order, membership and nothing readable.
import { q, one, tx, fail, b64, bytes, isUuid, isId, spend } from './db.mjs';
import { signedIn, withDevice, handOver } from './auth.mjs';
import { areFriends } from './people.mjs';
import { nudge, nudgeChat } from './live.mjs';
import { dropFiles, dropChatFiles } from './files.mjs';
import { checkInfo, checkEntry } from './mls.mjs';
const MAX_MESSAGE = 256 * 1024, MAX_COMMIT = 4 * 1024 * 1024, PAGE = 8 * 1024 * 1024, MAX_PEOPLE = 50, KEEP_TAIL = 50, STALE_DAYS = 30;
const member = async (userId, chatId) => {
  if (!isId(chatId)) throw fail(400, 'bad chat');
  const g = await one(`SELECT c.*, m.role FROM chats c JOIN chat_members m ON m.chat_id=c.id WHERE c.id=$1 AND m.user_id=$2`, [chatId, userId]);
  if (!g) throw fail(404, 'You’re not in this chat.');
  return g;
};
const suffixed = (p) => ({ ...p, bodyLimit: 9 * 1024 * 1024 });
/** Pages stop at 200 rows or about 8 MB, whichever comes first, so no page is ever too big to send. */
const page = (rows, size) => { const out = []; let n = 0; for (const r of rows) { n += size(r); if (out.length && n > PAGE) break; out.push(r); } return { rows: out, more: out.length < rows.length || rows.length === 200 }; };

export async function chatRoutes(app) {
  // ---- one-time keys, so people can be added while they're away
  app.post('/api/keys', { preHandler: withDevice }, async (req) => {
    const list = (Array.isArray(req.body?.keys) ? req.body.keys.slice(0, 40) : []).filter((k) => k && typeof k === 'object');
    await tx(async (c) => {
      if (req.body?.replace) await c.query('DELETE FROM key_packages WHERE device_id=$1', [req.me.device_id]);
      for (const k of list) {
        if (k.lastResort) await c.query('DELETE FROM key_packages WHERE device_id=$1 AND last_resort', [req.me.device_id]);
        await c.query('INSERT INTO key_packages(ref,device_id,body,last_resort) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [bytes(k.ref, 64), req.me.device_id, bytes(k.body, 32768), !!k.lastResort]);
      }
      const n = (await c.query('SELECT count(*)::int n FROM key_packages WHERE device_id=$1', [req.me.device_id])).rows[0].n;
      if (n > 60) throw fail(400, 'too many keys');
    });
    return { left: (await one('SELECT count(*)::int n FROM key_packages WHERE device_id=$1 AND NOT last_resort', [req.me.device_id])).n };
  });
  app.get('/api/keys', { preHandler: withDevice }, async (req) => {
    const r = await one('SELECT count(*) FILTER (WHERE NOT last_resort)::int left, bool_or(last_resort) spare FROM key_packages WHERE device_id=$1', [req.me.device_id]);
    return { left: r.left, spare: !!r.spare };
  });
  app.post('/api/keys/claim', { preHandler: withDevice, config: { rateLimit: { max: Number(process.env.AUTH_LIMIT) || 60, timeWindow: '1 minute' } } }, async (req) => {
    const u = await one('SELECT id, handle, account_pub FROM users WHERE handle=$1 AND banned_at IS NULL', [String(req.body?.handle ?? '')]);
    const allowed = u && (u.id === req.me.id || await tx((c) => areFriends(c, req.me.id, u.id))
      || (isId(req.body?.chat) && await one('SELECT 1 x FROM chat_members a JOIN chat_members b USING (chat_id) WHERE chat_id=$1 AND a.user_id=$2 AND b.user_id=$3', [req.body.chat, req.me.id, u.id])));
    if (!allowed) throw fail(403, 'You can only add people who have accepted you.');
    const keys = await tx(async (c) => {
      const out = [];
      for (const d of (await c.query('SELECT id FROM devices WHERE user_id=$1 AND last_seen > now() - interval \'90 days\' AND id<>$2 ORDER BY last_seen DESC LIMIT 8', [u.id, req.me.device_id])).rows) {
        const one = (await c.query(`DELETE FROM key_packages WHERE ref=(SELECT ref FROM key_packages WHERE device_id=$1 AND NOT last_resort ORDER BY at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING ref, body`, [d.id])).rows[0]
          ?? (await c.query('SELECT ref, body FROM key_packages WHERE device_id=$1 AND last_resort', [d.id])).rows[0];
        if (one) out.push({ device: d.id, ref: b64(one.ref), body: b64(one.body) });
      }
      return out;
    });
    nudge([u.id], { t: 'keys' });
    return { handle: u.handle, pub: b64(u.account_pub), keys };
  });

  // ---- chats
  app.get('/api/chats', { preHandler: signedIn }, async (req) => {
    const { rows } = await q(`
      SELECT c.id, c.kind, c.epoch, me.role, (SELECT max(seq) FROM log l WHERE l.chat_id=c.id) AS last,
             json_agg(json_build_object('handle', u.handle, 'role', m.role) ORDER BY m.joined) AS members
        FROM chat_members me JOIN chats c ON c.id=me.chat_id JOIN chat_members m ON m.chat_id=c.id JOIN users u ON u.id=m.user_id
       WHERE me.user_id=$1 GROUP BY c.id, me.role`, [req.me.id]);
    return { chats: rows.map((r) => ({ ...r, epoch: Number(r.epoch), last: Number(r.last ?? 0) })) };
  });
  app.post('/api/chats', suffixed({ preHandler: withDevice }), async (req) => {
    const { id, kind, withWhom } = req.body ?? {};
    if (!isId(id) || !['direct', 'group'].includes(kind)) throw fail(400, 'bad chat');
    const info = bytes(req.body.info, MAX_COMMIT); checkInfo(info, id, 0); spend(req.me.id, info.length);
    const made = await tx(async (c) => {
      let pair = null;
      if (kind === 'direct') {
        const o = (await c.query('SELECT id FROM users WHERE handle=$1', [String(withWhom ?? '')])).rows[0];
        if (!o || !(await areFriends(c, req.me.id, o.id))) throw fail(403, 'They haven’t accepted you yet.');
        pair = [req.me.id, o.id].sort().join(':');
      }
      const r = await c.query('INSERT INTO chats(id,kind,pair,group_info) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, kind, pair, info]);
      if (!r.rowCount) return { exists: (await c.query('SELECT id FROM chats WHERE pair=$1', [pair])).rows[0]?.id ?? null };
      await c.query(`INSERT INTO chat_members(chat_id,user_id,role) VALUES ($1,$2,'owner')`, [id, req.me.id]);
      await c.query('INSERT INTO cursors(chat_id,device_id) VALUES ($1,$2)', [id, req.me.device_id]);
      return { id };
    });
    nudge([req.me.id], { t: 'chats' });
    return made;
  });
  app.get('/api/chats/:id/info', { preHandler: withDevice }, async (req) => {
    const g = await member(req.me.id, req.params.id);
    return { epoch: Number(g.epoch), info: b64(g.group_info) };
  });
  /** Who should be in the group: people, and the devices they still use. Members' apps prune the rest. */
  app.get('/api/chats/:id/roster', { preHandler: withDevice }, async (req) => {
    await member(req.me.id, req.params.id);
    const { rows } = await q(`SELECT u.handle, m.role, u.account_pub, coalesce(array_agg(d.id) FILTER (WHERE d.id IS NOT NULL), '{}') devices
       FROM chat_members m JOIN users u ON u.id=m.user_id LEFT JOIN devices d ON d.user_id=u.id WHERE m.chat_id=$1 GROUP BY u.id, m.role`, [req.params.id]);
    return { members: rows.map((r) => ({ handle: r.handle, role: r.role, pub: b64(r.account_pub), devices: r.devices })) };
  });

  app.post('/api/chats/:id/log', suffixed({ preHandler: withDevice }), async (req) => {
    const b = req.body ?? {}, me = req.me, dev = me.device_id;
    const g = await member(me.id, req.params.id);
    if (g.kind === 'direct') {
      const other = await one('SELECT user_id FROM chat_members WHERE chat_id=$1 AND user_id<>$2', [g.id, me.id]);
      if (other && !(await tx((c) => areFriends(c, me.id, other.user_id)))) throw fail(403, 'You can’t message them right now.');
    }
    if (b.kind === 'message') {
      const cid = typeof b.cid === 'string' && /^[\w-]{8,40}$/.test(b.cid) ? b.cid : null;
      const body = bytes(b.body, MAX_MESSAGE); checkEntry(body, g.id, Number(g.epoch), 'message'); spend(me.id, body.length);
      // Lock the chat before taking a number: numbers must become visible in order, or a reader who sees 6
      // before 5 is committed would move past 5 and never fetch it.
      const r = await tx(async (c) => {
        const { epoch } = (await c.query('SELECT epoch FROM chats WHERE id=$1 FOR UPDATE', [g.id])).rows[0];
        const was = cid && (await c.query('SELECT seq, at FROM log WHERE chat_id=$1 AND device_id=$2 AND cid=$3', [g.id, dev, cid])).rows[0];
        return was || (await c.query(`INSERT INTO log(chat_id,epoch,kind,device_id,cid,body) VALUES ($1,$2,'message',$3,$4,$5) RETURNING seq, at`, [g.id, epoch, dev, cid, body])).rows[0];
      });
      nudgeChat(g.id).catch(() => {});
      return { seq: Number(r.seq), at: r.at };
    }
    if (b.kind !== 'commit' || !Number.isInteger(b.epoch)) throw fail(400, 'bad entry');
    const removes = Array.isArray(b.removes) ? [...new Set(b.removes.map(String))].slice(0, MAX_PEOPLE) : [];
    const adds = Array.isArray(b.adds) ? b.adds.slice(0, 400) : [];
    const commit = bytes(b.body, MAX_COMMIT), info = bytes(b.info, MAX_COMMIT); checkEntry(commit, g.id, b.epoch, 'commit', b.joined === true); checkInfo(info, g.id, b.epoch + 1); spend(me.id, commit.length + info.length);
    const gone = [];
    const out = await tx(async (c) => {
      // One winner per epoch. The loser catches up and tries again, so the group can never split in two.
      const bump = await c.query('UPDATE chats SET epoch=epoch+1, group_info=$3 WHERE id=$1 AND epoch=$2', [g.id, b.epoch, info]);
      if (!bump.rowCount) throw fail(409, 'Someone else changed the group first.');
      const row = (await c.query(`INSERT INTO log(chat_id,epoch,kind,device_id,body) VALUES ($1,$2,'commit',$3,$4) RETURNING seq, at`, [g.id, b.epoch, dev, commit])).rows[0];
      for (const t of (await c.query('SELECT u.id, m.role FROM users u JOIN chat_members m ON m.user_id=u.id AND m.chat_id=$1 WHERE u.handle = ANY($2::text[])', [g.id, removes])).rows) {   // names not here any more: just tidying their keys away
        if (t.id === me.id || t.role === 'owner' || g.kind === 'direct' || g.role === 'member' || (t.role === 'admin' && g.role !== 'owner')) throw fail(403, 'You can’t remove them.');
        await leave(c, g.id, t.id); gone.push(t.id);
      }
      if (adds.length) {
        const w = (await c.query('INSERT INTO welcome_bodies(chat_id,seq,body) VALUES ($1,$2,$3) RETURNING id', [g.id, row.seq, bytes(b.welcome, MAX_COMMIT)])).rows[0];
        for (const a of adds) {
          if (!isUuid(a?.device)) throw fail(400, 'bad device');
          const d = (await c.query('SELECT user_id FROM devices WHERE id=$1', [a.device])).rows[0];
          if (!d || (await c.query('SELECT 1 FROM cursors WHERE chat_id=$1 AND device_id=$2', [g.id, a.device])).rowCount) continue;   // only devices new to this chat get a welcome
          const already = (await c.query('SELECT 1 FROM chat_members WHERE chat_id=$1 AND user_id=$2', [g.id, d.user_id])).rowCount;
          if (!already) {
            if (g.kind === 'group' && g.role === 'member') throw fail(403, 'Only people who run the group can add others.');
            if (!(await areFriends(c, me.id, d.user_id))) throw fail(403, 'You can only add people who have accepted you.');
            if (g.kind === 'direct') {
              const u2 = (await c.query('SELECT pair FROM chats WHERE id=$1', [g.id])).rows[0].pair.split(':');
              if (!u2.includes(d.user_id)) throw fail(403, 'This chat is just for two.');
            }
            await c.query('INSERT INTO chat_members(chat_id,user_id) VALUES ($1,$2)', [g.id, d.user_id]);
          }
          await c.query('DELETE FROM welcomes w USING welcome_bodies wb WHERE w.body_id=wb.id AND wb.chat_id=$1 AND w.device_id=$2', [g.id, a.device]);
          await c.query('INSERT INTO welcomes(body_id,device_id,ref) VALUES ($1,$2,$3)', [w.id, a.device, bytes(a.ref, 64)]);
          await c.query('INSERT INTO cursors(chat_id,device_id,seq) VALUES ($1,$2,$3) ON CONFLICT (chat_id,device_id) DO UPDATE SET seq=$3, at=now()', [g.id, a.device, row.seq]);
        }
        if ((await c.query('SELECT count(*)::int n FROM chat_members WHERE chat_id=$1', [g.id])).rows[0].n > MAX_PEOPLE) throw fail(400, `Groups hold up to ${MAX_PEOPLE} people.`);
      }
      if (b.joined) await c.query('INSERT INTO cursors(chat_id,device_id,seq) VALUES ($1,$2,$3) ON CONFLICT (chat_id,device_id) DO UPDATE SET seq=$3, at=now()', [g.id, dev, row.seq]);
      return { seq: Number(row.seq), at: row.at };
    });
    nudgeChat(g.id, gone).catch(() => {});
    return out;
  });
  app.get('/api/chats/:id/log', { preHandler: withDevice }, async (req) => {
    const g = await member(req.me.id, req.params.id), since = Math.max(0, Math.floor(Number(req.query.since)) || 0);
    const p = page((await q('SELECT seq,epoch,kind,device_id,body,at FROM log WHERE chat_id=$1 AND seq>$2 ORDER BY seq LIMIT 200', [g.id, since])).rows, (r) => r.body.length);
    return { epoch: Number(g.epoch), gap: Number(g.pruned_to) > since, more: p.more, entries: p.rows.map((r) => ({ seq: Number(r.seq), epoch: Number(r.epoch), kind: r.kind, device: r.device_id, body: b64(r.body), at: r.at })) };
  });
  app.post('/api/chats/:id/seen', { preHandler: withDevice }, async (req) => {
    const g = await member(req.me.id, req.params.id), seq = Math.floor(Number(req.body?.seq)) || 0;
    await q(`INSERT INTO cursors(chat_id,device_id,seq) VALUES ($1,$2,$3) ON CONFLICT (chat_id,device_id) DO UPDATE SET seq=greatest(cursors.seq,$3), at=now()`, [g.id, req.me.device_id, seq]);
    return { ok: true };
  });
  app.post('/api/chats/:id/leave', { preHandler: signedIn }, async (req) => {
    const g = await member(req.me.id, req.params.id);
    const left = await tx(async (c) => {
      await handOver(c, g.id, req.me.id); await leave(c, g.id, req.me.id);
      const n = (await c.query('SELECT count(*)::int n FROM chat_members WHERE chat_id=$1', [g.id])).rows[0].n;
      return n;
    });
    if (!left) { await dropChatFiles(g.id); await q('DELETE FROM chats WHERE id=$1', [g.id]); }
    nudgeChat(g.id, [req.me.id], 'roster').catch(() => {});
    return { ok: true };
  });
  app.post('/api/chats/:id/role', { preHandler: signedIn }, async (req) => {
    const g = await member(req.me.id, req.params.id), role = req.body?.role;
    if (g.role !== 'owner' || !['admin', 'member'].includes(role)) throw fail(403, 'Only the owner can do that.');
    await q(`UPDATE chat_members SET role=$3 FROM users u WHERE chat_id=$1 AND user_id=u.id AND u.handle=$2 AND role<>'owner'`, [g.id, String(req.body.handle), role]);
    nudgeChat(g.id).catch(() => {}); return { ok: true };
  });

  app.get('/api/welcomes', { preHandler: withDevice }, async (req) => {
    const { rows } = page((await q('SELECT w.id, w.ref, b.chat_id, b.seq, b.body FROM welcomes w JOIN welcome_bodies b ON b.id=w.body_id WHERE w.device_id=$1 ORDER BY w.id LIMIT 10', [req.me.device_id])).rows, (r) => r.body.length);
    return { welcomes: rows.map((r) => ({ id: Number(r.id), ref: b64(r.ref), chat: r.chat_id, seq: Number(r.seq), body: b64(r.body) })) };
  });
  app.post('/api/welcomes/:id/done', { preHandler: withDevice }, async (req) => {
    await q('DELETE FROM welcomes WHERE id=$1 AND device_id=$2', [Math.floor(Number(req.params.id)) || 0, req.me.device_id]);
    await q('DELETE FROM welcome_bodies b WHERE NOT EXISTS (SELECT 1 FROM welcomes w WHERE w.body_id=b.id)');
    return { ok: true };
  });

  // ---- your own sealed history
  app.post('/api/vault', suffixed({ preHandler: signedIn }), async (req) => {
    const list = Array.isArray(req.body?.items) ? req.body.items.slice(0, 200) : [];
    await tx(async (c) => { await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [req.me.id]); for (const i of list) {
      if (!isId(i.chat) || !Number.isSafeInteger(i.seq)) throw fail(400, 'bad item');
      const body = bytes(i.body, MAX_MESSAGE); spend(req.me.id, body.length); await c.query('INSERT INTO vault(user_id,chat_id,seq,body) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [req.me.id, i.chat, i.seq, body]);
    } });
    return { ok: true };
  });
  app.get('/api/vault/:chat', { preHandler: signedIn }, async (req) => {
    if (!isId(req.params.chat)) throw fail(400, 'bad chat');
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER, after = Number(req.query.after) || 0;
    const { rows, more } = page((req.query.after !== undefined
      ? await q('SELECT id,seq,body FROM vault WHERE user_id=$1 AND chat_id=$2 AND id>$3 ORDER BY id LIMIT 200', [req.me.id, req.params.chat, after])
      : await q('SELECT id,seq,body FROM vault WHERE user_id=$1 AND chat_id=$2 AND seq<$3 ORDER BY seq DESC LIMIT 200', [req.me.id, req.params.chat, before])).rows, (r) => r.body.length);
    return { more, items: rows.map((r) => ({ id: Number(r.id), seq: Number(r.seq), body: b64(r.body) })) };
  });
  app.post('/api/vault/:chat/forget', { preHandler: signedIn }, async (req) => {
    if (!isId(req.params.chat)) throw fail(400, 'bad chat');
    const seqs = Array.isArray(req.body?.seqs) ? req.body.seqs.map(Number).filter(Number.isSafeInteger) : null;
    if (seqs) await q('DELETE FROM vault WHERE user_id=$1 AND chat_id=$2 AND seq=ANY($3::bigint[])', [req.me.id, req.params.chat, seqs]);
    else await q('DELETE FROM vault WHERE user_id=$1 AND chat_id=$2', [req.me.id, req.params.chat]);
    return { ok: true };
  });
  app.get('/api/kv', { preHandler: signedIn }, async (req) => ({ items: (await q('SELECT key, body FROM vault_kv WHERE user_id=$1', [req.me.id])).rows.map((r) => ({ key: r.key, body: b64(r.body) })) }));
  app.put('/api/kv/:key', { preHandler: signedIn }, async (req) => {
    if (req.params.key.length > 80) throw fail(400, 'bad key'); const n = (await one('SELECT count(*)::int n, coalesce(sum(length(body)),0)::int b FROM vault_kv WHERE user_id=$1', [req.me.id])); if (n.n > 5000 || n.b > 32e6) throw fail(400, 'too many');
    const body = bytes(req.body?.body, 65536); spend(req.me.id, body.length); await q('INSERT INTO vault_kv(user_id,key,body) VALUES ($1,$2,$3) ON CONFLICT (user_id,key) DO UPDATE SET body=$3, at=now()', [req.me.id, req.params.key, body]);
    nudge([req.me.id], { t: 'kv' }); return { ok: true };
  });
  void dropFiles;
}
async function leave(c, chat, user) {
  await c.query('DELETE FROM chat_members WHERE chat_id=$1 AND user_id=$2', [chat, user]);
  await c.query('DELETE FROM cursors WHERE chat_id=$1 AND device_id IN (SELECT id FROM devices WHERE user_id=$2)', [chat, user]);
  await c.query('DELETE FROM welcomes w USING welcome_bodies b, devices d WHERE w.body_id=b.id AND b.chat_id=$1 AND d.id=w.device_id AND d.user_id=$2', [chat, user]);
}
/** Delete entries every active device already has; people's own sealed copies are in their vaults. */
export async function prune() {
  const { rows } = await q(`SELECT chat_id FROM log GROUP BY chat_id HAVING count(*) > $1`, [KEEP_TAIL]);
  for (const { chat_id } of rows) await tx(async (c) => {
    const h = (await c.query(`SELECT least((SELECT min(cu.seq) FROM cursors cu WHERE cu.chat_id=$1 AND cu.at > now() - $2 * interval '1 day'),
      (SELECT seq FROM log WHERE chat_id=$1 ORDER BY seq DESC OFFSET $3 LIMIT 1)) AS to`, [chat_id, STALE_DAYS, KEEP_TAIL])).rows[0].to;
    if (!h) return;
    const del = await c.query(`DELETE FROM log WHERE chat_id=$1 AND seq<=$2`, [chat_id, h]);           // a device that falls further behind lets itself back in
    if (del.rowCount) await c.query('UPDATE chats SET pruned_to=greatest(pruned_to,$2) WHERE id=$1', [chat_id, h]);
  });
  await q('DELETE FROM sessions WHERE expires_at<now()');
  await q(`DELETE FROM devices WHERE last_seen < now() - interval '120 days' AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.device_id=devices.id)`);
}
