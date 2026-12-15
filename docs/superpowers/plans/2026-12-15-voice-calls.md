# One-to-one Voice Calls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People in a direct chat can call each other by voice. Calls run through Cloudflare's relay, and the audio carries an extra encryption layer whose key travels inside MLS.

**Architecture:**
- **Signalling** is MLS application messages (`t: 'c'`) in the direct chat. They're sent straight out with `chat.signal()`, not through the outbox, and only the closing `end` message is recorded as a chat line.
- **`core/call.js`** is a browser-agnostic state machine. It gets its WebRTC, microphone and transform pieces injected, so node tests can drive it with fakes.
- **`app/src/rtc.js`** supplies the real pieces: `RTCPeerConnection` with relay-only ICE, and `RTCRtpScriptTransform` running `app/src/callworker.js`. The worker seals each frame with `core/callcrypt.js`.

**Tech Stack:** WebRTC, `RTCRtpScriptTransform`, WebCrypto AES-GCM, Cloudflare TURN API, Svelte 5, Fastify, node:test, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-voice-calls-design.md`

## Global Constraints

- **Browsers:** Chrome 141+, Firefox 117+, Safari with `RTCRtpScriptTransform`. With no `RTCRtpScriptTransform`, no call is ever made. The button shows "This browser can’t make calls safely yet."
- **Relay:** production uses `iceTransportPolicy: 'relay'` and only `turn:`/`turns:` URLs. The direct-connection mode exists only when the server has `TEST_CALLS_DIRECT=1` (tests).
- **Secrets:** `CF_TURN_KEY_ID` and `CF_TURN_TOKEN` live only in `/etc/deadp0et.env`. Never log, return or commit them.
- **Cloudflare credentials:** `POST https://rtc.live.cloudflare.com/v1/turn/keys/{CF_TURN_KEY_ID}/credentials/generate-ice-servers` with `{"ttl": 7200}` and `Authorization: Bearer {CF_TURN_TOKEN}`. The URL can be overridden by `CF_TURN_URL` for tests.
- **Timing:** ring for 45 s. An offer older than 60 s is never rung.
- **Media key:** 32 random bytes per call, base64 in the offer. The caller seals with direction byte 0 and the callee with 1.
- **Copy:** sentence case, plain verbs, no apologies. Use the chat lines and button labels exactly as given in Task 2 and Task 6.
- **CSP** stays unchanged.
- **Commits** end with the two attribution lines: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_01BUV5WtvmJtEvaG1CnfPTTi`. Push after each commit.

## Review Focus

1. **Glare,** where both people press call at once. Exactly one call results, the one with the smaller `id`, and nobody is left on "Calling…". *(Task 4 test)*
2. **The network drops mid-call.** A peer connection that stays `disconnected` for 10 s, or goes `failed`, ends the call with an `end` line on whichever side is still there. It doesn't sit on "live" forever. *(Task 4 test)*
3. **Microphone refused or missing.** The caller sends no offer and sees "deadp0et can’t use your microphone." The callee sends `decline`. *(Task 4 test)*
4. **The same offer delivered twice,** or after the caller has already sent `end`. It rings once, or not at all. *(Task 4 test)*
5. **A call arriving while another chat is open, or in a chat whose peer isn't pinned.** The first rings full-screen. The second, or anything from a group chat, is ignored. *(Task 4 test)*

---

### Task 1: Frame sealing

**Files:**
- Create: `core/callcrypt.js`
- Test: `test/callcrypt.test.mjs`

**Interfaces:**
- Produces:
  - `importCallKey(raw: Uint8Array /*32*/): Promise<CryptoKey>`
  - `sealFrame(key: CryptoKey, dir: 0|1, n: number, data: Uint8Array): Promise<Uint8Array>`
  - `openFrame(key: CryptoKey, dir: 0|1, frame: Uint8Array): Promise<Uint8Array|null>`

Frame format: a 4-byte big-endian counter `n`, then AES-GCM-256 ciphertext with its tag. The 12-byte IV is `[dir, 0,0,0,0,0,0,0, n as 4 bytes BE]`. `openFrame` takes `n` from the frame. It returns `null` if the frame is shorter than 20 bytes or doesn't open, and never throws.

- [ ] **Step 1: Write the failing tests**

```js
test('a sealed frame opens with the same key and direction', async () => {
  const k = await importCallKey(rand(32)), d = new Uint8Array([1, 2, 3, 250]);
  const f = await sealFrame(k, 0, 7, d); assert.equal(f.length, 4 + 4 + 16); assert.deepEqual([...f.subarray(0, 4)], [0, 0, 0, 7]);
  assert.deepEqual(await openFrame(k, 0, f), d);
});
test('wrong key, wrong direction, tampering or junk give null', async () => {
  const k = await importCallKey(rand(32)), f = await sealFrame(k, 0, 1, new Uint8Array(40));
  assert.equal(await openFrame(await importCallKey(rand(32)), 0, f), null); assert.equal(await openFrame(k, 1, f), null);
  const t = f.slice(); t[10] ^= 1; assert.equal(await openFrame(k, 0, t), null); assert.equal(await openFrame(k, 0, new Uint8Array(5)), null);
});
```

- [ ] **Step 2:** Run `node --test test/callcrypt.test.mjs`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the three functions in `core/callcrypt.js` with `crypto.subtle`. Import nothing from the DOM, because the worker uses it too.
- [ ] **Step 4:** Run `node --test test/callcrypt.test.mjs`. Expected: PASS.
- [ ] **Step 5:** Commit: `git add core/callcrypt.js test/callcrypt.test.mjs && git commit -m "Calls: seal each audio frame under the call key"`

### Task 2: The call message and its chat line

**Files:**
- Modify: `core/fold.js` (`clean()` and `fold()`)
- Modify: `app/src/Talk.svelte` (render `sys: 'call'`)
- Test: `test/fold.test.mjs` (create)

**Interfaces:**
- Produces: `clean()` accepts these `t: 'c'` bodies, and nothing else for `t: 'c'`:
  - `{t:'c', k:'offer', id, sdp, key}`
  - `{t:'c', k:'answer', id, sdp}`
  - `{t:'c', k:'decline'|'busy', id}`
  - `{t:'c', k:'end', id, secs, caller}`

  Field limits: `id` is 32 hex characters. `sdp` is a string of at most 20000 characters. `key` is base64 decoding to 32 bytes. `secs` is an integer from 0 to 86400. `caller` is a handle matching `^[a-z0-9_]{3,24}$`.
- Produces: `fold()` turns a `k:'end'` event into `{ seq, at, sys:'call', from, caller, secs }`.
- Produces: `callLine(item, me): string`, exported from `core/fold.js`:
  - `secs > 0` and under 60: `Call, ${secs} sec`
  - otherwise `secs > 0`: `Call, ${Math.round(secs/60)} min`
  - `secs === 0` and `caller === me`: `No answer`
  - `secs === 0` otherwise: `Missed call`

- [ ] **Step 1: Write the failing tests:** `clean` keeps each of the 5 kinds and strips extra fields. It refuses each of the following:
  - a bad `id`;
  - a 31-byte `key`;
  - an `sdp` of 20001 characters;
  - `secs` of -1 or 86401;
  - an unknown `k`.

  Also: `fold([{seq:5, at:'…', u:'theo', b:{t:'c',k:'end',id,secs:0,caller:'mara'}}], [], 'mara')` gives one item with `sys:'call'`, and `callLine` gives the four strings above (for example `'Call, 45 sec'`, `'Call, 4 min'` for 240, `'No answer'` and `'Missed call'`).
- [ ] **Step 2:** Run `node --test test/fold.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement it in `core/fold.js`. In `Talk.svelte`, render a `sys:'call'` item the same way as the other `sys` lines, with the text `callLine(item, me)`.
- [ ] **Step 4:** Run `node --test test/fold.test.mjs`, then `npm test`. Expected: all PASS.
- [ ] **Step 5:** Commit: "Calls: the call message schema and its chat line".

### Task 3: Relay credentials from the server

**Files:**
- Create: `server/calls.mjs` (registered in `server/server.mjs`)
- Modify: `test/world.mjs` (`boot(extraEnv)` passes env through; it already does for the admin vars)
- Test: `test/server.test.mjs`

**Interfaces:**
- Produces: `GET /api/calls/ice`. It requires sign-in and is rate limited to 20 a minute. It returns one of:
  - `{ on: false }` when `CF_TURN_KEY_ID` is unset and `TEST_CALLS_DIRECT` isn't `1`;
  - `{ on: true, policy: 'relay', iceServers: [{ urls: string[], username, credential }] }`, keeping only `turn:`/`turns:` URLs from Cloudflare's answer;
  - `{ on: true, policy: 'all', iceServers: [] }` when `TEST_CALLS_DIRECT=1`.

  If Cloudflare fails or takes more than 5 s, it answers 503 `{ error: 'Calls aren’t working right now. Try again in a minute.' }`.

- [ ] **Step 1: Write the failing test** `relay credentials: signed in only, relay URLs only, nothing stored`:
  - Start a stub on `127.0.0.1:0` that answers `{ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478','turn:turn.cloudflare.com:3478?transport=udp','turns:turn.cloudflare.com:443?transport=tcp'], username:'u', credential:'c' }] }`, and records the `Authorization` header and the body.
  - Boot a second server with `CF_TURN_KEY_ID=kid`, `CF_TURN_TOKEN=tok`, `CF_TURN_URL=<stub>`, or restart the shared one, whichever `world.mjs` allows.
  - Assert:
    - the request signed out gives 401;
    - signed in, the answer has `policy` `'relay'`, and its `urls` are only the two `turn` ones;
    - the stub saw `Bearer tok`, the path containing `/kid/`, and `ttl` of 7200;
    - with the stub returning 500, the answer is 503.
- [ ] **Step 2:** Run `node --test --test-name-pattern="relay credentials" test/server.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement `server/calls.mjs`. Use `fetch` with `AbortSignal.timeout(5000)`. Make no logging of the token, and no database writes.
- [ ] **Step 4:** Run the test. Expected: PASS. Then run `npm test`.
- [ ] **Step 5:** Commit: "Calls: short-lived relay credentials from Cloudflare".

### Task 4: The call state machine

**Files:**
- Create: `core/call.js`
- Modify: `core/chat.js`:
  - add `signal(b)`;
  - in sync, send a cleaned `t:'c'` body with `k !== 'end'` to `this.app.signal?.(this, r.from, b, x.at)` and leave it out of `fresh`.
- Modify: `core/engine.js`: `signal(chat, from, b, at) { this.calls?.heard(chat, from, b, at); }`
- Test: `test/calls.test.mjs`

**Interfaces:**
- Consumes: Task 2's bodies, Task 3's `/api/calls/ice`, and `chat.send(b)` for `end`.
- Produces: `chat.signal(b): Promise<void>`. Inside `this.one`, it encrypts, saves the group state, and posts `{kind:'message', cid: hex(rand(9)), body}`. It never touches the outbox or the events, and it throws when the post fails.
- Produces: `class Calls` in `core/call.js`:
  - `constructor(app, io)`, where `io = { ice(): Promise<{on, policy, iceServers}>, peer(config): PeerLike, mic(): Promise<MediaStream>, protect(pc, key: Uint8Array, dir: 0|1): void, now(): number, after(ms, fn): cancel }`. `PeerLike` is the subset of `RTCPeerConnection` the class uses: `addTrack`, `createOffer`, `createAnswer`, `setLocalDescription`, `setRemoteDescription`, `localDescription`, `iceGatheringState` plus the `icegatheringstatechange` event, the `connectionState` plus `connectionstatechange` event, `track` event, `getStats` and `close`.
  - `state`: `{ phase: 'idle'|'calling'|'ringing'|'connecting'|'live', chat?, peer?, id?, since?, muted?, note? }`. `note` holds the last ending reason for the screen: `'busy'|'declined'|'no answer'|'ended'|'mic'|'failed'|'elsewhere'`.
  - `on(fn): unsub`, called with `state` on every change.
  - `canCall(chat): boolean`: a direct chat, its peer in `app.known`, and `state.phase === 'idle'`.
  - `start(chat)`, `answer()`, `decline()`, `hangUp()`, `mute(on: boolean)`, `remote(): MediaStream|null`, `stats(): Promise<{ energy: number, sealed: boolean }>`
  - `heard(chat, from: {handle, device}, b, at)`

Rules (each one is a test):
- `start` → `mic()`. If that fails, the note is `'mic'` and no signal is sent. Otherwise:
  1. `ice()`, then `peer({iceServers, iceTransportPolicy: policy})`;
  2. `addTrack`, then `protect(pc, key, 0)`;
  3. create the offer and wait for `iceGatheringState === 'complete'`;
  4. `chat.signal({t:'c',k:'offer',id,sdp,key})` and phase `'calling'`;
  5. after 45 s with no answer, `chat.send(end with secs 0)`, with the note `'no answer'`.
- An offer from the chat's peer, in a direct chat with a pinned peer, fresher than 60 s, with an unseen `id`, while idle, sets phase `'ringing'` on every one of the callee's devices.
- While not idle, an offer from someone else gets `signal({k:'busy'})`.
- A duplicate `id`, or an `id` already ended, is ignored.
- Glare: while `'calling'` that same peer, an offer whose `id` is less than ours wins. We drop our call silently, with no end line, and ring at once. One with a greater `id` is ignored, because the other side will yield.
- `answer` → `mic()`. If that fails, it sends `decline` with the note `'mic'`. Otherwise it sets up the peer with dir 1, answers, waits for gathering, signals `answer`, and goes to phase `'connecting'`. Its own other devices hear an `answer` from their own handle and a different device, and go idle with the note `'elsewhere'`.
- `decline` → `signal({k:'decline'})`. The caller then sends `end` with secs 0, with the note `'declined'`.
- `connectionState === 'connected'` → phase `'live'` and `since = now()`.
- `'failed'`, or `'disconnected'` lasting 10 s, means `hangUp()` with the note `'failed'`.
- `hangUp` while live → `chat.send({t:'c',k:'end',id,secs: round((now-since)/1000),caller})`. While calling, it sends with secs 0.
- Hearing `end` closes the call without sending another.
- `mute(on)` sets `enabled = !on` on the local track.

- [ ] **Step 1: Write the failing tests** in `test/calls.test.mjs`:
  - Use a fake `io`: a fake clock and `after`, a `FakePeer` that records calls and lets the test fire `connectionstatechange`, and a `mic` that can reject.
  - Use fake chats with `kind`, `peer`, `signal()` and `send()` that push to arrays.
  - Fake `app.known` with the peer pinned.
  - One test per rule above, including the five Review Focus cases. For example, `glare: the smaller id wins and only one call is made`, and `a dropped connection ends the call after 10 seconds`.
- [ ] **Step 2:** Run `node --test test/calls.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement `core/call.js`, `chat.signal` and the sync hook. Call ids come from `hex(rand(16))`.
- [ ] **Step 4:** Run `node --test test/calls.test.mjs`, then `npm test`. Expected: all PASS.
- [ ] **Step 5:** Commit: "Calls: ringing, answering, busy, glare and hang-up".

### Task 5: Real WebRTC and the frame worker

**Files:**
- Create: `app/src/rtc.js`, `app/src/callworker.js`
- Modify: `app/src/store.svelte.js`: build `app.calls = new Calls(app, io)` with the `rtc.js` io, and drive `cloth.voice()` from the call's audio levels

**Interfaces:**
- Consumes: Task 1 functions in the worker, and Task 4's `io` shape.
- Produces: `export const supported: boolean` (`'RTCRtpScriptTransform' in window`) and `export function io(): Io` from `app/src/rtc.js`.
  - `protect(pc, key, dir)` attaches `new RTCRtpScriptTransform(worker, { mode: 'send', key, dir })` to each sender. Receivers get the same with `mode: 'receive'` and `dir: 1 - dir`, as they're added in `track`.
  - `mic()` asks for `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })`.
- The worker handles `rtctransform`. Send mode replaces each `frame.data` with `sealFrame(…, n++)`. Receive mode drops frames that `openFrame` returns `null` for.

- [ ] **Step 1:** No node test. This is browser-only, and Task 7's journey covers it. Write `rtc.js` and `callworker.js`.
- [ ] **Step 2:** Run `npm run build`. Expected: the build succeeds and emits a worker chunk under `dist/assets/`.
- [ ] **Step 3:** Commit: "Calls: WebRTC through the relay, each frame sealed in a worker".

### Task 6: Call screens

**Files:**
- Create: `app/src/Call.svelte`
- Modify: `app/src/Talk.svelte` (call button), `app/src/App.svelte` (mount `Call` when `app.calls.state.phase !== 'idle'` or there's a note to show for 4 s)

**Copy (exact):**
- Header button: aria-label `Call ${peer}`, hidden when `/api/calls/ice` says `on: false`. When `!supported`, a tap says `This browser can’t make calls safely yet.`
- Calling: `Calling ${peer}…`, button `Cancel`
- Ringing: `${peer} is calling`, buttons `Answer` and `Decline`
- Connecting: `Connecting…`
- Live: `${peer}`, a timer `m:ss`, buttons `Mute` / `Unmute` and `End`
- Notes:
  - busy: `${peer} is on another call.`
  - declined: `${peer} can’t talk right now.`
  - no answer: `No answer.`
  - mic: `deadp0et can’t use your microphone.`
  - failed: `The call dropped.`
  - elsewhere: `Answered on another device.`

Ringing is a two-tone Web Audio pattern, 0.4 s on and 0.2 s on, every 3 s. It stops on any phase change. A remote `<audio autoplay>` element plays `app.calls.remote()`. A wake lock is requested while live, where supported.

- [ ] **Step 1:** Build the screens. Check the layout with screenshots at 390×844 and 1280×800 in Task 7's journey.
- [ ] **Step 2:** Run `npm run build`. Expected: the build succeeds.
- [ ] **Step 3:** Commit: "Calls: call button, ringing, in-call and missed-call screens".

### Task 7: Browser journey

**Files:**
- Create: `test/call.mjs` (run with `node test/call.mjs chromium|firefox`, following `test/browser.mjs`: `boot({ TEST_CALLS_DIRECT: '1' })`, `stage`, `launch`)
- Modify: `test/browser.mjs`: none

**Steps the script runs:**
1. mara and theo join and connect, and mara opens their chat.
2. mara presses `Call theo`. theo sees `mara is calling` and answers. Both reach the live timer.
3. Within 8 s, theo's `app.calls.stats()` shows `energy` rising and `sealed === true`. Reach it through `page.evaluate`; expose `window.app` only when `location.search` contains `test` (the stage already loads with a query).
4. mara presses `Mute`. Over 3 s, theo's energy rises less than 10% of the unmuted rate.
5. mara presses `End`. Both chats show `Call, N sec`.
6. theo calls mara and mara declines. theo sees `mara can’t talk right now.` Both chats show `No answer` for theo and `Missed call` for mara.
7. Take screenshots: `tmp/shots/call-ringing.png`, `call-live.png` and `call-live-desk.png`.
8. Check for no page errors, no requests leaving the origin, and no sideways scroll.

- [ ] **Step 1:** Write `test/call.mjs`.
- [ ] **Step 2:** Run `node test/call.mjs chromium`, then `node test/call.mjs firefox`. Expected: `CALLS GOOD in chromium` and `CALLS GOOD in firefox`.
- [ ] **Step 3:** Look at the three screenshots, and fix anything cramped or misaligned.
- [ ] **Step 4:** Commit: "Calls: browser journey in Chromium and Firefox".

### Task 8: Telling people, and going live

**Files:**
- Modify: `app/what-we-see.html` (calls in "We can see", "Who else is in the way" and "What we don’t do"; "Last changed" date), `README.md` (calls in "How it works")

**Copy for the page:**
- **We can see** gets: `That a call probably happened between two people, and roughly when, because their apps ask us for relay access and exchange a few sealed messages`.
- **Who else is in the way** gets: `<b>Calls</b> go through Cloudflare’s relay, so the two people on a call never see each other’s internet address. The relay sees both addresses and how long the call lasts, but not what’s said: the audio is locked twice, once by the browser and once with a key only the two devices have.`
- **What we don’t do** becomes: `The app doesn’t contact anyone but our server, except Cloudflare’s relay during a call`.

- [ ] **Step 1:** Edit the page and the README. Run `npm run build`.
- [ ] **Step 2:** Run `npm test`, `node test/browser.mjs chromium` and `node test/call.mjs chromium`. Expected: all pass.
- [ ] **Step 3:** Uri creates the TURN key in Cloudflare and adds `CF_TURN_KEY_ID` and `CF_TURN_TOKEN` to `/etc/deadp0et.env`. Then run `deploy/deploy.sh`.
- [ ] **Step 4:** Run `curl` on `/api/calls/ice` while signed out. Expected: 401. Uri makes a call between two real phones, one on mobile data and one on Wi-Fi.
- [ ] **Step 5:** Commit and push: "Calls: say what we and Cloudflare can see".
