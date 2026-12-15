// The whole app minus the screen: who you are, who you know, and your chats.
import { api } from './api.js';
import { db } from './db.js';
import { Chat } from './chat.js';
import { newDeviceKeys, newKeyPackage } from './group.js';
import * as acct from './account.js';
import { b64, unb64, te, td, derive, seal, open, uuid, same, pad, unpad } from './bytes.js';
const KEYS = 12;
export class Engine {
  constructor() { this.me = null; this.people = { friends: [], asking: [], asked: [], blocked: [] }; this.chats = new Map(); this.kv = {}; this.listeners = new Set(); this.online = false; this.hurry = false;
    /* Is this the account key of <handle>? Yours, or the one pinned when you connected with them (that is the only place a pin comes
       from), or for someone you don't know, the one the server holds for that name, never pinned. null: couldn't ask right now. */
    this.seen = new Map();
    this.pins = async (handle, pub, joining) => { if (handle === this.me.handle) return same(pub, this.account.publicKey); const k = b64(pub); if (this.known[handle]) return this.known[handle] === k;
      let s = this.seen.get(handle); if (s === undefined) { try { s = (await api.get(`/api/people/key/${encodeURIComponent(handle)}`)).pub; } catch (e) { if (e.status !== 404) return null; s = null; } this.seen.set(handle, s); if (this.seen.size > 2000) this.seen.clear(); }
      return s === null ? !!joining : s === k; };                                          // a name nobody holds any more: only inside a group being joined whole
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, data) { for (const f of this.listeners) f(type, data); }
  changed(chat) { this.emit('chat', chat); }
  arrived(chat, events) { const real = events.filter((e) => e.b.t === 'm'); if (real.length) this.emit('arrived', { chat, events: real }); const n = events.filter((e) => e.b.t === 'n').at(-1); if (n) this.#remember(chat); }
  sending(chat, b) { this.emit('sending', { chat, b }); if (b.t === 'n') queueMicrotask(() => this.#remember(chat)); }
  #remember(chat) { setTimeout(() => { const v = chat.view; if (v.name) this.putKv(`meta:${chat.id}`, { name: v.name, pic: v.pic }).catch(() => {}); }, 0); }
  dropped(chat) { this.chats.delete(chat.id); this.emit('chats'); }

  // ---- accounts
  door() { return api.get('/api/auth/door').then((r) => r.door); }
  async join(handle, password, invite) {
    handle = handle.trim().toLowerCase(); const a = await acct.makeAccount(handle, password), p = await api.get('/api/auth/puzzle');
    await api.post('/api/auth/join', { ...a.send, invite, puzzle: p.puzzle, answer: await acct.solvePuzzle(p.puzzle, p.bits) });
    await this.#settleIn(handle, a.accountKey); return a.code;
  }
  async login(handle, password) {
    handle = handle.trim().toLowerCase(); const { salt } = await api.post('/api/auth/salt', { handle }), h = await acct.signInHalves(password, salt);
    const r = await api.post('/api/auth/login', { handle, auth: b64(h.auth) }); await this.#arrive(r.handle, await acct.unlock(h.wrap, r.wrapped, r.handle), r.accountPub);
  }
  async recover(handle, code, password) {
    handle = handle.trim().toLowerCase(); const h = await acct.recoveryHalves(code); if (!h) throw new Error('A recovery code is 32 letters and numbers. Check for a missing group.');
    const r = await api.post('/api/auth/recover', { handle, recAuth: b64(h.auth) }), key = await acct.unlockWithRecovery(h.wrap, r.recWrapped, r.handle);
    await api.post('/api/auth/password', { recAuth: b64(h.auth), ...(await acct.newPassword(r.handle, password, key)) }); await this.#arrive(r.handle, key, r.accountPub);
  }
  async changePassword(old, next) { const { salt } = await api.post('/api/auth/salt', { handle: this.me.handle }), h = await acct.signInHalves(old, salt); await api.post('/api/auth/password', { oldAuth: b64(h.auth), ...(await acct.newPassword(this.me.handle, next, this.me.key)) }); }
  /** Swaps the recovery code for a new one, proved with the password. Returns the new code; the old one is dead. */
  async newRecoveryCode(password) { const { salt } = await api.post('/api/auth/salt', { handle: this.me.handle }), h = await acct.signInHalves(password, salt), r = await acct.replaceRecovery(this.me.handle, this.me.key);
    await api.post('/api/auth/recovery', { auth: b64(h.auth), ...r.send }); return r.code; }
  async #arrive(handle, key, pub) { if (!same((await acct.identity(key)).publicKey, unb64(pub))) throw new Error('The server handed back the wrong account. Nothing was opened.'); await this.#settleIn(handle, key); }
  async #settleIn(handle, key) {
    await db.wipe(); const device = uuid(), account = await acct.identity(key), dev = await newDeviceKeys(handle, device, account);
    await db.write({ set: { me: { handle, key, device }, dev, known: {} } }); await this.start();
  }
  async logout() { await api.post('/api/auth/logout').catch(() => {}); await this.#wipe(); }
  async deleteAccount(password) { const { salt } = await api.post('/api/auth/salt', { handle: this.me.handle }); await api.post('/api/auth/delete', { auth: b64((await acct.signInHalves(password, salt)).auth) }); await this.#wipe(); }
  async #wipe() { this.stop(); await db.wipe(); this.me = null; this.chats.clear(); this.people = { friends: [], asking: [], asked: [], blocked: [] }; this.known = {}; this.kv = {}; this.mismatch = []; this.account = this.vaultKey = this.dev = null; this.seen.clear(); this.emit('out'); }

  // ---- starting up
  /** true: signed in and showing what's on this device. false: nobody is signed in here. */
  async start() {
    const me = await db.get('me'); if (!me) return false;
    this.me = me; this.dev = await db.get('dev'); this.known = (await db.get('known')) ?? {}; this.kv = (await db.get('kv')) ?? {}; this.people = (await db.get('people')) ?? { friends: [], asking: [], asked: [], blocked: [] };
    this.account = await acct.identity(me.key); this.vaultKey = await derive(me.key, 'vault'); this.stopped = false;
    for (const c of (await db.get('chats')) ?? []) { const chat = new Chat(this, c.id, c); this.chats.set(c.id, chat); await chat.load().catch(() => {}); }
    this.emit('in'); this.ready = this.#connect().catch((e) => this.#trouble(e)); return true;
  }
  async #connect() {
    await api.post('/api/devices', { id: this.me.device, name: this.deviceName ?? '' });
    await this.pullKv(); await this.refreshPeople(); this.#listen();
    this.topUp().catch(() => {}); await this.refreshChats(); this.online = true; this.emit('online');
    clearInterval(this.poll); this.poll = setInterval(() => this.catchUp(), 45_000);
  }
  async #trouble(e) { if (e.status === 401) return this.#wipe(); this.online = false; this.emit('online'); if (!this.stopped) setTimeout(() => { if (this.me && !this.stopped) this.ready = this.#connect().catch((x) => this.#trouble(x)); }, 5000 + Math.random() * 3000); }
  stop() { this.stopped = true; clearInterval(this.poll); clearInterval(this.beat); this.ws?.close(); this.ws = null; }
  #listen() {
    if (!this.socket || this.ws || this.stopped) return; const ws = this.ws = this.socket(); let back;
    ws.onmessage = (m) => { let h; try { h = JSON.parse(m.data); } catch { return; } this.hear(h); };
    ws.onclose = (e) => { clearInterval(this.beat); if (this.ws === ws) this.ws = null; if (this.stopped) return; this.online = false; this.emit('online'); if (e.code === 4401) return this.#wipe(); clearTimeout(back); back = setTimeout(() => { this.#listen(); this.catchUp(); }, (this.wait = Math.min((this.wait ?? 500) * 2, 20_000))); };
    ws.onopen = () => { this.wait = 500; this.online = true; this.emit('online'); clearInterval(this.beat); this.beat = setInterval(() => { try { ws.send('1'); } catch { /* closing */ } }, 25_000); };
  }
  hear(h) { const quiet = (p) => p.catch(() => {});
    if (h.t === 'roster') { const c = this.chats.get(h.id); if (c) c.tidied = 0; h = { t: 'chat', id: h.id }; }
    if (h.t === 'chat') { const c = this.chats.get(h.id); quiet(c?.ready && !c.gone ? c.sync() : this.refreshChats()); } else if (h.t === 'people') quiet(this.refreshPeople()); else if (h.t === 'keys') quiet(this.topUp()); else if (h.t === 'chats') quiet(this.refreshChats()); else if (h.t === 'kv') quiet(this.pullKv()); }
  unreachable() { if (this.online) { this.online = false; this.emit('online'); } }
  async catchUp() { try { await this.refreshPeople(); await this.refreshChats(); for (const c of this.chats.values()) if (c.kin) c.pullVault().catch(() => {}); if (!this.online) { this.online = true; this.emit('online'); } } catch (e) { if (e.status === 401) this.#wipe(); else { this.online = false; this.emit('online'); } } }

  // ---- one-time keys
  topUp() { return (this.topping ??= this.#topUp().finally(() => { this.topping = null; })); }
  async #topUp() {
    const s = await api.get('/api/keys'), made = (await db.get('kpAt')) ?? 0, stale = Date.now() - made > 60 * 864e5;
    const mk = async (lastResort) => { const k = await newKeyPackage(this.dev); await db.set(`kp:${k.ref}`, { ...k, lastResort }); return { ref: k.ref, body: k.body, lastResort }; };
    if (!s.spare || stale) { await api.post('/api/keys', { replace: stale, keys: [await mk(true)] }); await db.set('kpAt', Date.now()); if (stale) s.left = 0; }
    if (s.left < KEYS / 2) for (let i = s.left; i < KEYS; i += 3) { const keys = []; for (let j = 0; j < 3; j++) { keys.push(await mk(false)); await new Promise((r) => setTimeout(r, 0)); } await api.post('/api/keys', { keys }); }
  }

  // ---- people
  async refreshPeople() { const p = await api.get('/api/people'), mismatch = []; let pinned = false;
    for (const x of [...p.friends, ...p.asking, ...p.asked]) { const k = this.known[x.handle]; if (!k) { this.known[x.handle] = x.pub; pinned = true; this.putKv(`pin:${x.handle}`, x.pub).catch(() => {}); } else if (k !== x.pub) mismatch.push(x.handle); }
    this.people = p; this.mismatch = mismatch; this.seen.clear(); if (pinned) await db.set('known', this.known); await db.set('people', p); this.emit('people'); }
  async ask(handle) { const r = await api.post('/api/people/ask', { handle: handle.trim().replace(/^@/, '').toLowerCase() }); await this.refreshPeople(); return r.state; }
  async person(handle, what) { await api.post(`/api/people/${encodeURIComponent(handle)}/${what}`); await this.refreshPeople(); }
  /** Hands over messages you can already read, with the keys to their files. Nothing is sent that you didn't pick. */
  report(chat, about, reason, note, messages) { return api.post('/api/reports', { about, reason, note, chat: chat?.id, group: chat?.kind === 'group', messages: messages.map((m) => ({ at: m.at, text: m.text, files: m.files })) }); }
  /** Sign one of your other devices out, and take it out of your chats from here. */
  async signOutDevice(id) { await api.del(`/api/devices/${id}`); for (const c of this.chats.values()) if (c.ready) await c.dropDevice(id).catch(() => {}); }
  async safetyNumber(handle) { return acct.safetyNumber(this.account.publicKey, unb64(this.known[handle])); }

  // ---- chats
  refreshChats() { return (this.refreshing ??= this.#refreshChats().finally(() => { this.refreshing = null; if (this.again) { this.again = false; return this.refreshChats(); } })); }
  async #refreshChats() {
    const { chats } = await api.get('/api/chats'), { welcomes } = await api.get('/api/welcomes');
    for (const i of chats) { const c = this.chats.get(i.id); if (c) c.update(i); else this.chats.set(i.id, new Chat(this, i.id, i)); }
    for (const c of this.chats.values()) if (!chats.some((i) => i.id === c.id) && !c.creating && !c.gone) { c.gone = true; if (!c.events.length) this.chats.delete(c.id); else c.redraw(); }
    for (const w of welcomes) { const c = this.chats.get(w.chat), kp = await db.get(`kp:${w.ref}`);
      if (c && kp && !(c.ready && c.cursor >= w.seq)) { try { await c.welcomed(w, kp); } catch (e) { console.warn('welcome', e.message); } }
      await api.post(`/api/welcomes/${w.id}/done`); if (kp && !kp.lastResort) await db.del(`kp:${w.ref}`); }
    for (const i of chats) { const c = this.chats.get(i.id); if (!c.ready) await c.load().catch(() => {}); if (!c.ready) { try { await c.enter(); } catch (e) { if (e.status === 401) throw e; c.waiting = true; } } if (c.ready) { c.waiting = false; c.sync().catch(() => {}); } }
    await this.#saveChats(); this.emit('chats');
  }
  #saveChats() { return db.set('chats', [...this.chats.values()].map((c) => ({ id: c.id, kind: c.kind, peer: c.fixedPeer, members: c.members.map((h) => ({ handle: h, role: c.roles[h] })) }))); }
  async openDirect(handle) {
    const had = [...this.chats.values()].find((c) => c.kind === 'direct' && c.peer === handle && !c.gone); if (had) return had;
    return this.#make('direct', [handle]);
  }
  async openGroup(name, handles, pic) { const c = await this.#make('group', handles); await c.rename(name, pic); return c; }
  async #make(kind, handles) {
    const r = await Chat.create(this, kind, handles); if (!r.chat) { await this.refreshChats(); const c = this.chats.get(r.exists); if (!c) throw new Error('Try again in a moment.'); return c; }
    const c = r.chat; c.creating = true; this.chats.set(c.id, c); await this.#saveChats(); this.emit('chats');
    try { const { none } = await c.add([...handles, this.me.handle]); c.notHere = none; } finally { c.creating = false; } this.emit('chats'); return c;
  }
  title(c) { return c.kind === 'direct' ? c.peer ?? 'Nobody' : c.view.name ?? this.kv[`meta:${c.id}`]?.name ?? c.members.filter((h) => h !== this.me.handle).join(', '); }
  picture(c) { return c.view.pic ?? this.kv[`meta:${c.id}`]?.pic ?? null; }

  // ---- small sealed notes to yourself: read marks, names, known keys
  async pullKv() { const { items } = await api.get('/api/kv'), k = await derive(this.vaultKey, 'notes'), out = {}; for (const i of items) { try { out[i.key] = JSON.parse(td.decode(unpad(await open(k, unb64(i.body), i.key)))); } catch { /* skip */ } }
    this.kv = out; for (const [n, v] of Object.entries(out)) if (n.startsWith('pin:') && !this.known[n.slice(4)]) this.known[n.slice(4)] = v; await db.write({ set: { kv: out, known: this.known } }); this.emit('chats'); }
  async putKv(key, value) { this.kv[key] = value; await db.set('kv', this.kv); await api.put(`/api/kv/${encodeURIComponent(key)}`, { body: b64(await seal(await derive(this.vaultKey, 'notes'), pad(te.encode(JSON.stringify(value))), key)) }); }
  unread(c) { const mark = this.kv[`read:${c.id}`] ?? 0; return c.view.list.filter((m) => !m.mine && !m.sys && !m.deleted && m.seq > mark).length; }
  markRead(c) { const last = c.view.list.filter((m) => m.seq < 1e14).at(-1)?.seq ?? 0; if (last <= (this.kv[`read:${c.id}`] ?? 0)) return; this.kv[`read:${c.id}`] = last; this.emit('chats'); clearTimeout(c.readT); c.readT = setTimeout(() => this.putKv(`read:${c.id}`, this.kv[`read:${c.id}`]).catch(() => {}), 1200); }
}
