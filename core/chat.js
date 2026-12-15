// One conversation. Everything that touches the group's keys runs one at a time, and is saved before it is sent.
import { Group, newChatId, keyOwner } from './group.js';
import { api } from './api.js';
import { db } from './db.js';
import { fold, clean } from './fold.js';
import { b64, unb64, te, td, seal, open, derive, pad, unpad, hex, rand, same } from './bytes.js';
const TIDY_MS = 60_000, RENEW_AFTER = 50;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export class Chat {
  constructor(app, id, info = {}) { this.app = app; this.id = id; this.kind = info.kind; this.roles = {}; this.members = []; this.group = null; this.cursor = 0; this.events = []; this.outbox = []; this.vq = []; this.vid = 0;
    this.joinEpoch = 0; this.sent = 0; this.gone = false; this.alarm = null; this.ready = false; this.older = false; this.kin = false; this.view = { list: [], name: null, pic: null }; this.update(info); }
  update(info) { if (info.kind && !this.kind) this.kind = info.kind; if (info.peer && !this.fixedPeer) this.fixedPeer = info.peer; if (info.members) { this.members = info.members.map((m) => m.handle); this.roles = Object.fromEntries(info.members.map((m) => [m.handle, m.role])); if (this.kind === 'direct' && !this.fixedPeer && this.app.me) this.fixedPeer = this.members.find((h) => h !== this.app.me.handle); } if (info.last !== undefined) this.serverLast = info.last; }
  #q = Promise.resolve();
  one(fn) { const r = this.#q.then(fn, fn); this.#q = r.catch(() => {}); return r; }
  get me() { return this.app.me.handle; }
  get peer() { return this.kind === 'direct' ? this.fixedPeer ?? null : null; }
  /** What this device will accept from a change to the group. */
  get rules() { return { direct: this.kind === 'direct', peer: this.peer, me: this.me, role: (h) => this.roles[h] ?? 'member', onRoster: (h) => this.members.includes(h) }; }
  get role() { return this.roles[this.me]; }
  /** Who can actually read this chat, from the keys themselves rather than the server's word. */
  get people() { return this.group?.active ? this.group.people() : this.members; }
  redraw() { this.view = fold(this.events, this.outbox, this.me); this.app.changed(this); }

  async load() {
    const [g, cur, out, vq, vid, je, sent, pc] = await Promise.all(['g', 'cur', 'out', 'vq', 'vid', 'je', 'sent', 'pc'].map((k) => db.get(`${k}:${this.id}`)));
    this.events = await db.events(this.id); this.outbox = out ?? []; this.vq = vq ?? []; this.vid = vid ?? 0; this.joinEpoch = je?.epoch ?? 0; this.kin = !!je?.kin; this.sent = sent ?? 0; this.cursor = cur ?? 0;
    if (g) this.group = Group.restore(this.app.dev, this.app.pins, g);
    if (pc && g) await this.#settle(pc);
    this.ready = !!this.group; this.redraw(); return this.ready;
  }
  #save(extra = {}) { return db.write({ ...extra, set: { [`g:${this.id}`]: this.group.save(), [`cur:${this.id}`]: this.cursor, [`vq:${this.id}`]: this.vq, ...extra.set } }); }
  #record(events) { for (const e of events) { const i = this.events.findIndex((x) => x.seq === e.seq); if (i >= 0 && e.b.t === 'lost') continue; if (i >= 0) this.events[i] = e; else this.events.push(e); this.vq.push(e.seq); } }

  // ---- joining
  static async create(app, kind, handles) {
    const id = newChatId(), c = new Chat(app, id, { kind, peer: kind === 'direct' ? handles[0] : undefined, members: [app.me.handle, ...handles].map((h) => ({ handle: h, role: h === app.me.handle ? 'owner' : 'member' })) });
    c.group = await Group.found(app.dev, app.pins, id);
    const r = await api.post('/api/chats', { id, kind, withWhom: kind === 'direct' ? handles[0] : undefined, info: b64(await c.group.info()) });
    if (r.exists !== undefined) return { exists: r.exists };
    await c.#save({ set: { [`je:${id}`]: { epoch: 0 } } }); c.ready = true;
    return { chat: c };
  }
  welcomed(w, kp) { return this.one(async () => {
    if (this.ready && this.group?.active && !this.gone) throw new Error('already in this chat');      // a welcome never replaces a group we're in
    const g = await Group.fromWelcome(this.app.dev, this.app.pins, unb64(w.body), kp, this.rules);
    if (g.id !== this.id) throw new Error('wrong group');
    this.group = g; this.cursor = w.seq; this.joinEpoch = g.epoch; this.gone = false; this.ready = true;
    if (!this.events.some((e) => e.seq === w.seq)) this.#record([{ chat: this.id, seq: w.seq, at: new Date().toISOString(), u: null, b: { t: 'sys', added: [this.me] } }]);
    await this.#save({ events: this.events.slice(-1), set: { [`je:${this.id}`]: { epoch: g.epoch, kin: this.kin } } }); this.redraw();
  }); }
  enter() { return this.one(() => this.#enter(false)); }
  async #enter(gap) { try { await this.#enter1(gap); } catch (e) { if (!e.refused) throw e; this.alarm = e.message; this.redraw(); } }
  async #enter1(gap) {
    for (let i = 0; ; i++) {
      const { info } = await api.get(`/api/chats/${this.id}/info`);
      const { group, epoch, commit } = await Group.enter(this.app.dev, this.app.pins, unb64(info), this.id, this.rules);
      // Coming back in after losing track: the group we rejoin must hold nobody we didn't already have.
      if (this.group) { const had = this.group.members(), extra = group.members().filter((b) => !had.some((o) => o.handle === b.handle && same(o.pub, b.pub))); if (extra.length) throw Object.assign(new Error(`${extra.map((b) => b.handle).join(', ')} appeared while this device was away`), { refused: true }); }
      let r; try { r = await api.post(`/api/chats/${this.id}/log`, { kind: 'commit', epoch, body: b64(commit), info: b64(await group.info()), joined: true }); }
      catch (e) { if (e.status === 409 && i < 5) { await wait(100 + Math.random() * 400); continue; } throw e; }
      this.group = group; this.cursor = r.seq; this.joinEpoch = group.epoch; this.kin = true; this.ready = true; this.gone = false; this.alarm = null;
      const ev = gap ? [{ chat: this.id, seq: r.seq, at: r.at, u: null, b: { t: 'gap' } }] : []; this.#record(ev);
      await this.#save({ events: ev, del: [`pc:${this.id}`], set: { [`je:${this.id}`]: { epoch: group.epoch, kin: true } } });
      break;
    }
    await this.pullVault().catch(() => {}); this.redraw();
  }

  // ---- receiving
  sync() { return this.one(async () => { await this.#sync(); await this.#flush(); await this.#tidy().catch(() => {}); await this.#renew().catch(() => {}); await this.pushVault().catch(() => {}); }); }
  async #sync() {
    if (!this.group || this.gone || this.alarm) return;
    for (;;) {
      let page; try { page = await api.get(`/api/chats/${this.id}/log?since=${this.cursor}`); }
      catch (e) { if (e.status === 404) { this.gone = true; this.redraw(); return; } throw e; }
      if (page.gap) { await this.#enter(true); continue; }
      if (!page.entries.length) return;
      const fresh = [], drop = []; let rejoin = false;
      try {
        for (const x of page.entries) {
          if (x.seq <= this.cursor) continue;                                                   // never go backwards, whatever the server says
          if (x.device === this.app.me.device) { this.cursor = x.seq; continue; }             // ours: already applied when it was made
          if (x.kind === 'commit' && x.epoch < this.group.epoch) { this.cursor = x.seq; continue; }
          let r; try { r = await this.group.apply(unb64(x.body), this.rules).catch(async (e) => { if (!e.refused) throw e; await this.#roster(); return this.group.apply(unb64(x.body), this.rules); }); }   // refused: check against a fresh member list once before raising the alarm
          catch (e) {
            if (e.status === 0 || this.group.unsure) throw Object.assign(new Error('offline'), { status: 0 });   // couldn't check someone's key: stop here and try again later
            if (e.intruder || e.refused) { this.alarm = e.message; break; }
            if (x.kind === 'commit') { rejoin = true; break; }                                 // can't follow the group from here: let ourselves back in
            if (x.epoch >= this.joinEpoch) fresh.push({ chat: this.id, seq: x.seq, at: x.at, u: null, b: { t: 'lost' } });
            this.cursor = x.seq; continue;
          }
          this.cursor = x.seq;
          if (!this.group.active) { rejoin = true; break; }
          if (r.body !== undefined) { if (!r.from) continue; const b = clean(r.body);
            if (!b) { if (x.epoch >= this.joinEpoch) fresh.push({ chat: this.id, seq: x.seq, at: x.at, u: null, b: { t: 'lost' } }); continue; }
            if (b.t === 'n' && this.kind === 'group' && !['owner', 'admin'].includes(this.roles[r.from.handle])) continue;   // only the people running a group may rename it
            fresh.push({ chat: this.id, seq: x.seq, at: x.at, u: r.from.handle, d: r.from.device, b }); }
          else if (r.added.length || r.removed.length) fresh.push({ chat: this.id, seq: x.seq, at: x.at, u: r.from?.handle ?? null, b: { t: 'sys', added: r.added, removed: r.removed } });
        }
        this.#record(fresh); const dead = this.#erase(fresh);
        await this.#save({ events: [...fresh, ...dead], drop }); if (dead.length) this.#forgetVault(dead.map((e) => e.seq));
      } catch (e) { await this.load(); throw e; }                                             // storage trouble: go back to what's on disk
      if (fresh.length) { this.app.arrived(this, fresh); this.redraw(); }
      if (this.alarm) { this.redraw(); return; }
      if (rejoin) { const still = (await api.get('/api/chats')).chats.some((c) => c.id === this.id); if (!still) { this.gone = true; this.redraw(); return; } await this.#enter(true); continue; }
      api.post(`/api/chats/${this.id}/seen`, { seq: this.cursor }).catch(() => {});
      if (!page.more) return;
    }
  }
  /** A deleted message is emptied here too, not just hidden. */
  #erase(fresh) { const out = []; for (const e of fresh) if (e.b.t === 'd') { const t = this.events.find((x) => x.seq === e.b.s && x.u === e.u && x.b.t === 'm'); if (t) { t.b = { t: 'm', c: t.b.c, b: ' ' }; out.push(t); }
      for (const x of this.events) if (x.b.t === 'e' && x.b.s === e.b.s && x.u === e.u) { x.b = { t: 'e', s: e.b.s, b: '' }; out.push(x); } } return out; }

  // ---- sending
  async send(b) { const o = { c: hex(rand(9)), at: new Date().toISOString(), b }; if (b.t === 'm') b.c = o.c;
    await this.one(async () => { this.outbox.push(o); await db.set(`out:${this.id}`, this.outbox); }); this.redraw(); this.app.sending?.(this, b);
    this.one(() => this.#flush()).then(() => this.pushVault()).catch(() => {}); return o.c; }
  async retry(c) { const o = this.outbox.find((x) => x.c === c); if (o) delete o.failed; this.redraw(); return this.sync(); }
  async discard(c) { await this.one(async () => { this.outbox = this.outbox.filter((x) => x.c !== c); await db.set(`out:${this.id}`, this.outbox); }); this.redraw(); }
  async #flush() {
    while (this.ready && this.group?.active && !this.gone && !this.alarm) {
      const o = this.outbox.find((x) => !x.failed); if (!o) return;
      if (this.kind === 'direct' && this.group.people().some((h) => h !== this.me && h !== this.peer)) { this.alarm = 'someone else is in this chat'; this.redraw(); return; }
      const body = b64(await this.group.encrypt(o.b));
      await db.set(`g:${this.id}`, this.group.save());             // never reuse a key, even if we crash right here
      let r; try { r = await api.post(`/api/chats/${this.id}/log`, { kind: 'message', cid: o.c, body }); }
      catch (e) { if (!e.status) this.app.unreachable(); if (!e.status || e.status === 429) throw e; o.failed = e.message; await db.set(`out:${this.id}`, this.outbox); this.redraw(); continue; }
      const ev = { chat: this.id, seq: r.seq, at: r.at, u: this.me, d: this.app.me.device, b: o.b };
      this.outbox = this.outbox.filter((x) => x !== o); this.#record([ev]); const dead = this.#erase([ev]); this.sent++;
      await this.#save({ events: [ev, ...dead], set: { [`out:${this.id}`]: this.outbox, [`sent:${this.id}`]: this.sent } });
      if (dead.length) this.#forgetVault(dead.map((x) => x.seq));
      this.redraw(); this.app.delivered?.(this, ev);
    }
  }

  // ---- changing who's here
  async #commit(make, extra = {}) {
    for (let i = 0; ; i++) {
      await this.#sync(); if (!this.group?.active || this.gone) throw new Error('You’re no longer in this group.');
      const plan = await make(); if (!plan) return null;
      const before = this.group.save(), r = await this.group.change(plan); if (!r) return null; const pc = { before, epoch: r.epoch, since: this.cursor };
      const info = b64(await this.group.info()), was = Group.restore(this.app.dev, this.app.pins, before).people(), now = this.group.people();
      await db.write({ set: { [`g:${this.id}`]: this.group.save(), [`pc:${this.id}`]: pc } });
      let res; try { res = await api.post(`/api/chats/${this.id}/log`, { kind: 'commit', epoch: r.epoch, body: b64(r.commit), info, welcome: r.welcome ? b64(r.welcome) : undefined, adds: plan.to, removes: plan.removes, ...extra }); }
      catch (e) {
        const landed = e.status ? null : await this.#landed(pc).catch(() => undefined);
        if (landed === undefined) throw e;                           // can't tell yet; settled at the next start
        if (!landed) { this.group = Group.restore(this.app.dev, this.app.pins, before); await db.write({ set: { [`g:${this.id}`]: before }, del: [`pc:${this.id}`] });
          if (e.status === 409 && i < 5) { await wait(80 + Math.random() * 500); continue; } throw e; }
        res = landed;
      }
      const ev = { chat: this.id, seq: res.seq, at: res.at, u: this.me, b: { t: 'sys', added: now.filter((h) => !was.includes(h)), removed: was.filter((h) => !now.includes(h)) } };
      const show = ev.b.added.length || ev.b.removed.length ? [ev] : []; this.#record(show); this.sent = 0;
      await this.#save({ events: show, del: [`pc:${this.id}`], set: { [`sent:${this.id}`]: 0 } }); this.redraw(); return res;
    }
  }
  /** Did the change we posted make it? The commit's log entry, null if someone else's won, throws if we can't see. */
  async #landed(pc) { let since = pc.since; for (;;) { const p = await api.get(`/api/chats/${this.id}/log?since=${since}`); const c = p.entries.find((x) => x.kind === 'commit' && x.epoch === pc.epoch); if (c) return c.device === this.app.me.device ? c : null; if (!p.more) return null; since = p.entries.at(-1).seq; } }
  async #settle(pc) { const l = await this.#landed(pc).catch((e) => { if (e.status === 404) return null; throw e; }); if (!l) { this.group = Group.restore(this.app.dev, this.app.pins, pc.before); await db.write({ set: { [`g:${this.id}`]: pc.before }, del: [`pc:${this.id}`] }); } else await db.del(`pc:${this.id}`); }
  /** Keys for people's devices, each checked to really be that person's device. strict: one person's trouble stops it all. */
  async #keysFor(handles, strict = true) { const add = [], to = [], none = []; const have = new Set(this.group.members().map((m) => m.device));
    for (const h of handles) { try { const r = await api.post('/api/keys/claim', { handle: h, chat: this.id }), pub = unb64(r.pub); if (r.handle !== h || !(await this.app.pins(h, pub))) throw new Error(`${h}’s identity doesn’t match the one you know. Nothing was sent.`);
        const k = r.keys.filter((x) => { const b = keyOwner(unb64(x.body)); return b && b.handle === h && b.device === x.device && same(b.pub, pub) && !have.has(x.device); });
        if (!k.length && !this.group.people().includes(h)) none.push(h); for (const x of k) { add.push(unb64(x.body)); to.push({ device: x.device, ref: x.ref }); } }
      catch (e) { if (strict) throw e; } } return { add, to, none }; }
  add(handles) { return this.one(async () => { let none = [], keys; await this.#commit(async () => { keys = await this.#keysFor(handles); none = keys.none; return keys.add.length ? { add: keys.add, to: keys.to } : null; });
    if (this.view.name) { this.outbox.push({ c: hex(rand(9)), at: new Date().toISOString(), b: { t: 'n', name: this.view.name, pic: this.view.pic ?? undefined, quiet: true } }); await db.set(`out:${this.id}`, this.outbox); }
    await this.#flush(); await this.app.refreshChats(); return { none }; }); }
  remove(handle) { return this.one(async () => { await this.#commit(async () => ({ drop: this.group.members().filter((m) => m.handle === handle).map((m) => m.device), removes: [handle] })); await this.app.refreshChats(); }); }
  rename(name, pic) { return this.send({ t: 'n', name, ...(pic !== undefined ? { pic } : {}) }); }
  async leave() { await api.post(`/api/chats/${this.id}/leave`); this.gone = true; await this.erase(); }
  async erase() { await this.one(async () => { await api.post(`/api/vault/${this.id}/forget`).catch(() => {}); await db.forgetChat(this.id); this.events = []; this.group = null; this.ready = false; }); this.app.dropped(this); }
  /** The server's member list, kept for the rules above. */
  async #roster() { const { members } = await api.get(`/api/chats/${this.id}/roster`); this.roles = Object.fromEntries(members.map((m) => [m.handle, m.role])); this.members = members.map((m) => m.handle); return new Map(members.map((m) => [m.handle, m])); }
  /** Housekeeping any member's app may do: clear out keys of people who left and devices that were signed out, and bring in anyone missing. */
  async #tidy(force) {
    if (!this.group?.active || this.gone || this.alarm || (!force && Date.now() - (this.tidied ?? 0) < TIDY_MS)) return; this.tidied = Date.now();
    // Taking keys away follows the server's word (the worst it can do is drop someone). Bringing people in never does: only a direct
    // chat's own other person, already known to this device, is let back in automatically.
    // Someone signed out everywhere keeps their last keys until they're back: taking them out whole is the owner's call, and they'd have no way back in.
    const look = async () => { const list = await this.#roster();
      const gone = (m) => m.device !== this.app.me.device && !list.get(m.handle)?.devices.includes(m.device), all = this.group.members();
      const drop = all.filter((m) => gone(m) && (!list.has(m.handle) || all.some((o) => o.handle === m.handle && !gone(o)))).map((m) => m.device);
      const p = this.peer, back = this.kind === 'direct' && p && this.app.known[p] && list.get(p)?.devices.length && !this.group.people().includes(p) ? [p] : []; return { drop, back }; };
    const l = await look(); if (!l.drop.length && !l.back.length) return;
    await wait(Math.random() * (this.app.hurry ? 50 : 2500));
    await this.#commit(async () => { const { drop } = await look(); return drop.length ? { drop } : null; });
    await this.#commit(async () => { const { back } = await look(); const k = back.length ? await this.#keysFor(back, false) : { add: [] }; return k.add.length ? { add: k.add, to: k.to } : null; });
  }
  /** Your own app takes a device you signed out away from your chats straight away, rather than waiting on others. */
  dropDevice(id) { return this.one(async () => { if (this.group?.active && !this.gone && !this.alarm) await this.#commit(async () => (this.group.members().some((m) => m.device === id) ? { drop: [id] } : null)); }); }
  tidy() { return this.one(() => this.#tidy(true)); }
  /** Fresh keys every so often, so a stolen key stops working. */
  async #renew() { if (this.sent >= RENEW_AFTER && this.group?.active) await this.#commit(async () => ({})); }

  // ---- your sealed copy, for your other devices
  async #vaultKey() { return (this.vk ??= await derive(this.app.vaultKey, `chat:${this.id}`)); }
  async pushVault() {
    while (this.vq.length) { const take = this.vq.slice(0, 50), key = await this.#vaultKey(), items = [];
      for (const s of new Set(take)) { const e = this.events.find((x) => x.seq === s); if (e) items.push({ chat: this.id, seq: s, body: b64(await seal(key, pad(te.encode(JSON.stringify({ at: e.at, u: e.u, d: e.d, b: e.b }))), `${this.id}:${s}`)) }); }
      if (items.length) await api.post('/api/vault', { items });
      this.vq = this.vq.slice(take.length); await db.set(`vq:${this.id}`, this.vq); } }
  async #forgetVault(seqs) { await this.pushVault().catch(() => {}); await api.post(`/api/vault/${this.id}/forget`, { seqs }).catch(() => {}); }
  async #unseal(items) { const key = await this.#vaultKey(), out = []; for (const i of items) { if (this.events.some((e) => e.seq === i.seq)) continue;
      try { out.push({ chat: this.id, seq: i.seq, ...JSON.parse(td.decode(unpad(await open(key, unb64(i.body), `${this.id}:${i.seq}`)))) }); } catch { /* not ours, or damaged */ } } return out; }
  async pullVault() {
    if (this.vid) { for (;;) { const { items, more } = await api.get(`/api/vault/${this.id}?after=${this.vid}`); if (!items.length) break; await this.#take(items); if (!more) break; } }
    else { const { items, more } = await api.get(`/api/vault/${this.id}`); await this.#take(items); this.older = more; }
    this.redraw(); }
  async #take(items) { const ev = await this.#unseal(items); this.events.push(...ev); this.vid = Math.max(this.vid, ...items.map((i) => i.id)); await db.write({ events: ev, set: { [`vid:${this.id}`]: this.vid } }); }
  async loadOlder() { const first = Math.min(...this.events.map((e) => e.seq)); const { items, more } = await api.get(`/api/vault/${this.id}?before=${first}`); const ev = await this.#unseal(items); this.events.push(...ev); await db.write({ events: ev }); this.older = more; this.redraw(); }
}
