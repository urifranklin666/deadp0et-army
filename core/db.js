// This device's private storage: keys, group state, history. Wiped on sign-out.
const NAME = 'deadp0et2'; let p = null, idb = globalThis.indexedDB;
export const useStorage = (f) => { idb = f; p = null; };      // tests only
const openDb = () => (p ??= new Promise((ok, no) => { const r = idb.open(NAME, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('events', { keyPath: ['chat', 'seq'] }); };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); p = null; }; ok(r.result); }; r.onerror = () => { p = null; no(r.error); }; }));
const run = async (mode, fn) => { const db = await openDb(); return new Promise((ok, no) => { const t = db.transaction(['kv', 'events'], mode); let out;
  try { out = fn(t.objectStore('kv'), t.objectStore('events')); } catch (e) { t.abort(); no(e); return; }
  t.oncomplete = () => ok(out instanceof IDBRequest ? out.result : out); t.onerror = t.onabort = () => no(t.error ?? new Error('storage failed')); }); };
const span = (chat) => IDBKeyRange.bound([chat, -Infinity], [chat, Infinity]);
export const db = {
  get: (k) => run('readonly', (kv) => kv.get(k)),
  set: (k, v) => run('readwrite', (kv) => { kv.put(v, k); }),
  del: (k) => run('readwrite', (kv) => { kv.delete(k); }),
  /** All of it lands, or none: state, cursor, history and queues must never disagree. */
  write: ({ set = {}, del = [], events = [], drop = [] }) => run('readwrite', (kv, ev) => { for (const [k, v] of Object.entries(set)) kv.put(v, k); for (const k of del) kv.delete(k); for (const e of events) ev.put(e); for (const k of drop) ev.delete(k); }),
  events: (chat) => run('readonly', (_kv, ev) => ev.getAll(span(chat))),
  forgetChat: (chat) => run('readwrite', (kv, ev) => { ev.delete(span(chat)); for (const k of ['g', 'cur', 'out', 'vq', 'vid', 'pc', 'je', 'sent']) kv.delete(`${k}:${chat}`); }),
  wipe: async () => { const d = await openDb(); d.close(); p = null; await new Promise((ok) => { const r = idb.deleteDatabase(NAME); r.onsuccess = r.onerror = r.onblocked = ok; }); },
};
