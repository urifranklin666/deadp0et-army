// MLS (RFC 9420) through ts-mls, with a hybrid post-quantum suite: an attacker must break both X25519 and
// ML-KEM-768, and signatures are ML-DSA-87. Nothing here is home-made cryptography; this file decides who to trust.
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import * as mls from 'ts-mls';
import { te, td, b64, unb64, hex, unhex, join, same, rand, sha256, pad, unpad } from './bytes.js';
export const SUITE = 'MLS_256_XWING_CHACHA20POLY1305_SHA512_MLDSA87';
const { encode, decode, wireformats, protocolVersions, defaultCredentialTypes, nodeTypes } = mls;
let suite; const getSuite = () => (suite ??= mls.getCiphersuiteImpl(SUITE, mls.nobleCryptoProvider));

/* A device's badge: "this key is <handle>'s device <id>", signed by the account. Everyone checks it, so the
   server can neither slip in a device nor rename one. */
const claim = (handle, device, pub, leafKey) => join(te.encode('deadp0et device v1\0'), te.encode(handle), new Uint8Array(1), device, pub, leafKey);
export function makeBadge(handle, deviceId, account, leafKey) {
  const h = te.encode(handle), d = unhex(deviceId.replace(/-/g, ''));
  return join(new Uint8Array([1, h.length]), h, d, account.publicKey, ml_dsa87.sign(claim(handle, d, account.publicKey, leafKey), account.secretKey));
}
export function readBadge(u) {
  if (!(u instanceof Uint8Array) || u[0] !== 1) return null; const n = u[1]; if (u.length !== 2 + n + 16 + 2592 + 4627) return null;
  const at = 2 + n, d = hex(u.subarray(at, at + 16)), handle = td.decode(u.subarray(2, at)); if (!/^[a-z0-9_]{3,24}$/.test(handle)) return null;   // the same rule as usernames: nothing invisible or look-alike
  return { handle, device: `${d.slice(0, 8)}-${d.slice(8, 12)}-${d.slice(12, 16)}-${d.slice(16, 20)}-${d.slice(20)}`,
    rawDevice: u.subarray(at, at + 16), pub: u.slice(at + 16, at + 2608), sig: u.subarray(at + 2608) };
}
const genuine = new Map();
async function badgeOk(credential, leafKey, pins, g) {
  if (credential?.credentialType !== defaultCredentialTypes.basic) return null;
  const b = readBadge(credential.identity); if (!b) return null;
  const id = hex(await sha256(join(credential.identity, leafKey)));
  if (!genuine.has(id)) { if (!ml_dsa87.verify(b.sig, claim(b.handle, b.rawDevice, b.pub, leafKey), b.pub)) return null; genuine.set(id, true); if (genuine.size > 4000) genuine.clear(); }
  const ok = await pins(b.handle, b.pub, g.joining); if (ok === null) g.unsure = true;          // null: couldn't ask just now; try the whole entry again later
  return ok ? b : null;
}
const CONFIG = { keyRetentionConfig: { ...mls.defaultKeyRetentionConfig, retainKeysForEpochs: 8, maximumForwardRatchetSteps: 1000 },
  lifetimeConfig: mls.defaultLifetimeConfig, keyPackageEqualityConfig: mls.defaultKeyPackageEqualityConfig, paddingConfig: { kind: 'padUntilLength', padUntilLength: 0 } };
const msg = (o) => encode(mls.mlsMessageEncoder, { version: protocolVersions.mls10, ...o });
const unmsg = (u) => { const m = decode(mls.mlsMessageDecoder, u); if (!m) throw new Error('unreadable entry'); return m; };

/** One device's long-term signing key, and its badge. */
export async function newDeviceKeys(handle, deviceId, account) {
  const k = await mls.generateSignatureKeyPair(await getSuite());
  return { sign: b64(k.signKey), pub: b64(k.publicKey), badge: b64(makeBadge(handle, deviceId, account, k.publicKey)) };
}
export async function newKeyPackage(dev) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const kp = await mls.generateKeyPackageWithKey({ cipherSuite: await getSuite(), credential: { credentialType: defaultCredentialTypes.basic, identity: unb64(dev.badge) },
    signatureKeyPair: { signKey: unb64(dev.sign), publicKey: unb64(dev.pub) }, lifetime: { notBefore: now - 86400n, notAfter: now + 110n * 86400n } });
  const body = msg({ wireformat: wireformats.mls_key_package, keyPackage: kp.publicPackage });
  return { ref: b64(await sha256(body)), body: b64(body), init: b64(kp.privatePackage.initPrivateKey), hpke: b64(kp.privatePackage.hpkePrivateKey) };
}
const revive = (kp, dev) => ({ keyPackage: unmsg(unb64(kp.body)).keyPackage, priv: { initPrivateKey: unb64(kp.init), hpkePrivateKey: unb64(kp.hpke), signaturePrivateKey: unb64(dev.sign) } });

export class Group {
  /** pins(handle, accountKey) -> is this the account key we know for that person? */
  constructor(dev, pins) { this.dev = dev; this.pins = pins; this.state = null; this.joining = false; this.unsure = false; }
  async ctx() {
    const pins = this.pins, g = this;
    return { cipherSuite: await getSuite(), clientConfig: CONFIG, authService: { batchSize: 32, async validateCredentialBatch(batches) {
      for (const x of batches.flat()) {
        const b = await badgeOk(x.credential, x.signaturePublicKey, pins, g);
        if (!b) return { kind: 'error', error: 'a device without a genuine badge' };
        if (x.oldCredential) { const o = readBadge(x.oldCredential.credential.identity); if (!o || o.handle !== b.handle || !same(o.pub, b.pub)) return { kind: 'error', error: 'a device changed owner' }; }
      }
      return { kind: 'ok' };
    } } };
  }
  static async found(dev, pins, id) {
    const g = new Group(dev, pins), { keyPackage, priv } = revive(await newKeyPackage(dev), dev);
    g.state = await mls.createGroup({ context: await g.ctx(), groupId: unhex(id), keyPackage, privateKeyPackage: priv }); return g;
  }
  static async fromWelcome(dev, pins, welcome, kp, rules) {
    const g = new Group(dev, pins), m = unmsg(welcome), { keyPackage, priv } = revive(kp, dev);
    if (m.wireformat !== wireformats.mls_welcome) throw new Error('not a welcome');
    g.joining = true; try { g.state = await mls.joinGroup({ context: await g.ctx(), welcome: m.welcome, keyPackage, privateKeys: priv }); } finally { g.joining = false; }
    if (g.unsure) throw Object.assign(new Error('offline'), { status: 0 }); g.#check(g.members(), rules); return g;
  }
  /** Let this device into a group its owner already belongs to, with nobody else awake. */
  static async enter(dev, pins, info, id, rules) {
    const g = new Group(dev, pins), gi = unmsg(info).groupInfo; if (!gi || hex(gi.groupContext.groupId) !== id) throw new Error('wrong group');
    const me = readBadge(unb64(dev.badge)), { keyPackage, priv } = revive(await newKeyPackage(dev), dev), context = await g.ctx();
    const go = (resync) => mls.joinGroupExternal({ context, groupInfo: gi, keyPackage, privateKeys: priv, resync });
    let again = true, r; g.joining = true; try { try { r = await go(true); } catch (e) { if (!/no prior leaf/.test(e.message)) throw e; again = false; r = await go(false); } } finally { g.joining = false; }
    if (g.unsure) throw Object.assign(new Error('offline'), { status: 0 });
    // Only ever join a group that already holds one of our own devices; the others check the same thing from their side.
    const kin = badges(r.newState.ratchetTree).filter((b) => b.handle === me.handle && same(b.pub, me.pub));
    if (!again && kin.length < 2) throw new Error('not a member yet');
    g.#check(badges(r.newState.ratchetTree), rules); g.state = r.newState; return { group: g, epoch: Number(gi.groupContext.epoch), commit: encode(mls.mlsMessageEncoder, r.commit) };
  }
  static restore(dev, pins, saved) { const g = new Group(dev, pins); g.state = decode(mls.clientStateDecoder, saved); if (!g.state) throw new Error('damaged'); return g; }
  save() { return encode(mls.clientStateEncoder, this.state); }
  get id() { return hex(this.state.groupContext.groupId); }
  get epoch() { return Number(this.state.groupContext.epoch); }
  get active() { return this.state.groupActiveState.kind !== 'removedFromGroup'; }
  members() { return badges(this.state.ratchetTree); }
  people() { return [...new Set(this.members().map((b) => b.handle))]; }
  async info() { return msg({ wireformat: wireformats.mls_group_info, groupInfo: await mls.createGroupInfoWithExternalPubAndRatchetTree(this.state, [], await getSuite()) }); }
  async encrypt(obj) {
    const r = await mls.createApplicationMessage({ context: await this.ctx(), state: { ...this.state, unappliedProposals: {} }, message: pad(te.encode(JSON.stringify(obj))) });
    this.state = r.newState; return encode(mls.mlsMessageEncoder, r.message);
  }
  /** Change who is in the group. add: key packages; drop: device ids. */
  async change({ add = [], drop = [] }) {
    const context = await this.ctx(), extra = [], epoch = this.epoch;
    const gone = new Set(drop); for (const b of this.members()) if (gone.has(b.device)) extra.push({ proposalType: mls.defaultProposalTypes.remove, remove: { removed: b.leaf } });
    for (const body of add) { try { const m = unmsg(body); if (m.wireformat !== wireformats.mls_key_package) continue; extra.push(await mls.processKeyPackage({ context, state: this.state, keyPackage: m.keyPackage })); } catch { /* one bad key mustn't stop the rest */ } }
    if (!extra.length && add.length + drop.length) return null;
    const r = await mls.createCommit({ context, state: { ...this.state, unappliedProposals: {} }, extraProposals: extra, ratchetTreeExtension: true });
    this.state = r.newState;
    return { epoch, commit: encode(mls.mlsMessageEncoder, r.commit), welcome: r.welcome ? encode(mls.mlsMessageEncoder, r.welcome) : null };
  }
  /** Apply one entry. Returns { body, from } for a message, { added, removed, from } for a change. */
  async apply(u, rules) {
    const m = unmsg(u), context = await this.ctx(), callback = (x) => { kind = x.kind; return this.#allowed(x, rules); }; let kind; this.unsure = false;
    if (m.wireformat === wireformats.mls_private_message) {
      const old = this.state, epoch = m.privateMessage.epoch;
      const tree = BigInt(epoch) === BigInt(old.groupContext.epoch) ? old.ratchetTree : old.historicalReceiverData.get(BigInt(epoch))?.ratchetTree;
      const r = await mls.processPrivateMessage({ context, state: old, privateMessage: m.privateMessage, callback });
      if (this.unsure) throw Object.assign(new Error('offline'), { status: 0 });
      if (r.actionTaken === 'reject') { if (kind !== 'proposal') throw refused(); this.state = r.newState; return { from: null, added: [], removed: [] }; }   // a loose proposal: dropped, nothing else
      const from = badges(tree ?? []).find((b) => b.leaf === Number(r.senderLeafIndex)) ?? null;
      if (r.kind === 'applicationMessage') { this.state = r.newState; return { body: JSON.parse(td.decode(unpad(r.message))), from }; }
      return this.#changed(r.newState, from, rules);
    }
    if (m.wireformat !== wireformats.mls_public_message) throw new Error('unexpected entry');
    // The only public entry we accept is someone's new device letting itself in.
    if (m.publicMessage.content.sender.senderType !== mls.senderTypes.new_member_commit) throw new Error('unexpected public entry');
    const before = this.members(), r = await mls.processPublicMessage({ context, state: this.state, publicMessage: m.publicMessage, callback });
    if (this.unsure) throw Object.assign(new Error('offline'), { status: 0 }); if (r.actionTaken === 'reject') throw refused();
    const after = badges(r.newState.ratchetTree), news = after.filter((a) => !before.some((b) => b.device === a.device && b.leaf === a.leaf && same(b.key, a.key) && same(b.hpke, a.hpke)));
    const who = news[0], lost = before.filter((b) => !after.some((a) => a.device === b.device));
    if (news.length !== 1 || !before.some((b) => b.handle === who.handle && same(b.pub, who.pub)) || lost.length) throw Object.assign(new Error('a stranger tried to let themselves in'), { intruder: true });
    return this.#changed(r.newState, who, rules);
  }
  /** What a change may do. Nobody may slip in a stranger, an ordinary member may not throw people out, and loose proposals are never taken. */
  #allowed(x, rules = {}) {
    if (x.kind === 'proposal') return 'reject';
    const P = mls.defaultProposalTypes, before = this.members(), ext = x.senderLeafIndex === undefined;
    for (const p of x.proposals) { const t = p.proposal.proposalType; if (!(t === P.add || t === P.remove || (ext && t === P.external_init))) return 'reject'; }
    if (ext) return 'accept';                                                       // someone's own new device: checked in apply
    const by = before.find((b) => b.leaf === Number(x.senderLeafIndex))?.handle, boss = ['owner', 'admin'].includes(rules.role?.(by));
    for (const p of x.proposals) if (p.proposal.proposalType === P.add) { const b = readBadge(p.proposal.add.keyPackage.leafNode.credential.identity); if (!b) return 'reject';
      if (!before.some((o) => o.handle === b.handle) && (rules.direct ? b.handle !== rules.peer : !boss)) return 'reject'; }
    const out = new Set(x.proposals.filter((p) => p.proposal.proposalType === P.remove).map((p) => Number(p.proposal.remove.removed)));
    for (const h of new Set(before.filter((b) => out.has(b.leaf)).map((b) => b.handle))) if (h !== by && before.every((b) => b.handle !== h || out.has(b.leaf)) && (rules.direct || !boss) && rules.onRoster?.(h)) return 'reject';
    return 'accept';
  }
  /** One device per id, and nobody a direct chat doesn't allow. */
  #check(list, rules = {}) {
    const ids = list.map((b) => b.device); if (new Set(ids).size !== ids.length) throw refused();
    if (rules.direct && list.some((b) => b.handle !== rules.me && b.handle !== rules.peer)) throw refused();
  }
  #changed(next, from, rules) {
    this.#check(badges(next.ratchetTree), rules);
    const before = this.people(); this.state = next; const after = this.active ? this.people() : before;
    return { from, added: after.filter((p) => !before.includes(p)), removed: before.filter((p) => !after.includes(p)) };
  }
}
function badges(tree) {
  const out = []; (tree ?? []).forEach((n, i) => { if (i % 2 || n?.nodeType !== nodeTypes.leaf) return;
    const b = readBadge(n.leaf.credential.identity); if (b) out.push({ ...b, leaf: i / 2, key: n.leaf.signaturePublicKey, hpke: n.leaf.hpkePublicKey }); });
  return out;
}
export const newChatId = () => hex(rand(16));
const refused = () => Object.assign(new Error('a change this app doesn’t allow'), { refused: true });
/** Whose device a key package says it is. */
export function keyOwner(body) { try { const m = unmsg(body); return m.wireformat === wireformats.mls_key_package ? readBadge(m.keyPackage.leafNode.credential.identity) : null; } catch { return null; } }
