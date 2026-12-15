// The thin layer between the engine and the screen.
import { Engine } from 'core/engine.js'; import { what } from 'core/fold.js'; import { carbon } from './carbon.js'; import { forget } from './photos.js';
export const cloth = carbon(document.getElementById('carbon'));
export const app = new Engine();
export const ui = $state({ v: 0, signedIn: null, online: true, chat: null, pane: null, toast: null, blocked: false, code: null, renewed: false, photo: null, report: null });
const bump = () => { ui.v++; };
app.deviceName = (() => { const a = navigator.userAgent, os = /iPhone/.test(a) ? 'iPhone' : /iPad/.test(a) ? 'iPad' : /Android/.test(a) ? 'Android' : /Windows/.test(a) ? 'Windows' : /Mac/.test(a) ? 'Mac' : /Linux/.test(a) ? 'Linux' : 'Device'; const br = /Firefox/.test(a) ? 'Firefox' : /Edg\//.test(a) ? 'Edge' : /Chrome/.test(a) ? 'Chrome' : /Safari/.test(a) ? 'Safari' : 'browser'; return `${os}, ${br}`; })();
app.socket = () => new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`);
app.on((type, d) => {
  if (type === 'in') ui.signedIn = true; else if (type === 'out') { sessionStorage.clear(); forget(); ui.signedIn = false; ui.chat = null; ui.pane = null; }
  else if (type === 'online') ui.online = app.online;
  else if (type === 'sending' && d.b.t === 'm') cloth.sent(innerWidth > 800 ? innerWidth * .66 : innerWidth * .6);
  else if (type === 'arrived' && d.events.some((e) => Date.now() - new Date(e.at) < 60_000)) cloth.arrived(innerWidth > 800 ? innerWidth * .45 : innerWidth * .3);
  bump();
});
let t; export function say(text, bad = false) { ui.toast = { text, bad }; clearTimeout(t); t = setTimeout(() => { ui.toast = null; }, bad ? 7000 : 3500); }
export const attempt = async (fn) => { try { return await fn(); } catch (e) { say(e.status === undefined && !/[.!]$/.test(e.message) ? 'That didn’t work. Please try again.' : e.message, true); console.warn(e); return undefined; } };
/** Only one tab may use the keys at a time: two would repeat each other's and spoil them. */
export async function begin() {
  if (navigator.locks) { const got = await new Promise((r) => { navigator.locks.request('deadp0et', { ifAvailable: true }, (l) => { r(!!l); return l ? new Promise(() => {}) : undefined; }).catch(() => r(true)); }); if (!got) { ui.blocked = true; navigator.locks.request('deadp0et', () => location.reload()); return; } }
  navigator.storage?.persist?.().catch(() => {}); const i = await app.start().catch((e) => { console.error(e); return false; }); if (!i) ui.signedIn = false;
}
addEventListener('offline', () => app.me && app.unreachable()); addEventListener('online', () => app.me && app.catchUp()); document.addEventListener('visibilitychange', () => { if (!document.hidden && app.me && app.online !== undefined) app.catchUp(); });
export const when = (iso) => { const d = new Date(iso), n = new Date(); if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); if (n - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' }); return d.toLocaleDateString([], { day: 'numeric', month: 'short' }); };
export const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
export const preview = (c) => { const m = c.view.list.findLast((x) => !x.sys); if (!m) return c.waiting ? 'Waiting to be let in' : 'Say something'; const who = m.mine ? 'You: ' : c.kind === 'group' ? `${m.from}: ` : ''; return who + (m.deleted ? 'deleted a message' : m.text || what(m.files)); };
export const lastAt = (c) => c.view.list.at(-1)?.at ?? new Date(0).toISOString();
