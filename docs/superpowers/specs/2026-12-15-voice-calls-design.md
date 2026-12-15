# One-to-one voice calls: design

Approved by Uri on 2026-12-15 (plan step 4). Relay: Cloudflare's TURN service, Uri's pick.

## Why

People on deadp0et can message each other but not talk live. Calls must keep the app's promise: only the two people on the call can hear it, the encryption stays post-quantum, and neither caller learns the other's internet address.

## Goals

- A voice call between the two people in a direct chat, from the web app, on phones and computers.
- Audio encrypted end to end with a post-quantum-protected key, on top of the browser's own call encryption.
- Audio always goes through Cloudflare's relay, so callers never see each other's addresses and this server's home address stays hidden.
- The chat records "Call, 4 min" or "Missed call".

## Non-goals

- Group calls and video calls (not planned).
- Ringing when deadp0et isn't open. The web can't do it; it comes with the Android app (step 5).

## Anti-goals (a failure even if calls "work")

- The server, or Cloudflare, being able to hear a call or step into its set-up.
- A call falling back to sending audio straight between the two people, showing their addresses.
- A browser that can't add our own encryption layer making a call anyway with only the browser's (non-post-quantum) encryption.

## Approaches considered

| Relay | Trade-off | Verdict |
|---|---|---|
| Cloudflare TURN | Free up to 1,000 GB a month; hides the home address; Cloudflare sees who calls whom and for how long, as it already sees message timings | **Chosen** |
| coturn on this server | Needs router port forwards; every caller learns the home address | Rejected |
| A rented VPS with coturn | ~$5 a month; one more company | Rejected |
| Direct peer to peer | Callers see each other's addresses | Rejected |

Media key: a fresh random 32-byte key per call, sent inside the MLS-encrypted offer, rather than an MLS exporter secret. The exporter changes every epoch, and a commit (for example housekeeping) between offer and answer would leave the two sides with different keys.

## Design

**Setting up a call** travels as MLS application messages in the direct chat: body `{ t: 'c', k, id, ... }` where `k` is `offer`, `answer`, `end`, `decline` or `busy`. The offer carries the SDP and the media key, and the answer carries the SDP and the answering device's id. ICE isn't trickled: each side waits for gathering to finish, relay-only, so it's one message each way. `clean()` gets a strict schema for `t: 'c'`.
- An offer older than 60 seconds is never rung (for example when history arrives on a new device).
- Answering on one device stops the caller's other devices ringing, because they see the answer from their own account.
- A second offer while on a call gets `busy`.
- If nobody answers in 45 seconds, the caller sends `end` and it shows as missed.

**Audio:** WebRTC with `iceTransportPolicy: 'relay'`, using short-lived Cloudflare TURN credentials. Opus. Each encoded frame goes through `RTCRtpScriptTransform` in a worker, sealed with AES-GCM under the call key. The IV comes from a direction byte and a frame counter, and the counter is sent with the frame. A frame that won't open is dropped. If a browser lacks `RTCRtpScriptTransform`, the call button explains that this browser can't make calls safely yet.

**Server:** `GET /api/calls/ice`, signed in and rate limited. It asks Cloudflare for credentials (`POST https://rtc.live.cloudflare.com/v1/turn/keys/{CF_TURN_KEY_ID}/credentials/generate-ice-servers`, ttl 2 hours) and returns only the TURN URLs. With no key configured, calls are off and the button is hidden. It stores nothing.

**Screens:**
- A phone button in the direct chat header.
- A full-screen incoming call with the caller's name, a ring made with Web Audio (no file), Answer and Decline.
- During a call: a timer, Mute and End. The carbon cloth reacts to both voices, as it does for voice messages.
- No Speaker button, because browsers can't switch a phone's earpiece and speaker.
- The chat line comes from the `end` message: who called, and the length or "Missed call".

**The "what we can and can't see" page** gains calls. We can tell a call probably happened (a relay key request and a few messages) but never hear it. Cloudflare's relay sees both callers' internet addresses and how long the call lasted. "The app doesn't contact anyone but our server" becomes "except Cloudflare's call relay, during a call".

## Constraints

- Browsers: Chrome 141+, Firefox 117+, Safari with `RTCRtpScriptTransform`.
- The CSP stays as it is. WebRTC traffic isn't governed by `connect-src`, and the worker is loaded from `'self'`.
- Secrets `CF_TURN_KEY_ID` and `CF_TURN_TOKEN` live only in `/etc/deadp0et.env`.

## Left to the builder

The exact frame format, the ring sound, the layout details, and the browser-test harness. Local tests use host candidates instead of relay, because there's no TURN in tests.

## Testing

- Unit tests for the frame seal and open, the `t: 'c'` schema, and the call state machine (ringing, answer elsewhere, busy, timeout, a stale offer).
- A Chromium and a Firefox journey with fake microphones: a call connects, audio energy arrives, a wrong key gives silence, and mute works.
- Uri on two real phones, one on mobile data and one on Wi-Fi, through Cloudflare's relay.
