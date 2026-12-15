# deadp0et

A messenger anyone can join, where only the people in a chat can read it: messages, photos, videos, voice messages and groups. It runs at [deadp0et.army](https://deadp0et.army).

**It hasn't been checked by outside security experts.** Don't bet your safety on it.

What the server can and can't see is written out in plain English at [deadp0et.army/what-we-see](https://deadp0et.army/what-we-see) (source: `app/what-we-see.html`).

## How it works

- Chats use MLS (RFC 9420) through [ts-mls](https://github.com/LukaJCB/ts-mls), suite `MLS_256_XWING_CHACHA20POLY1305_SHA512_MLDSA87`: post-quantum ML-KEM-768 combined with X25519, and ML-DSA-87 signatures.
- Each account has a signing key that signs each of its devices, so the server can't add a device of its own. The account key is sealed under the password (stretched with Argon2id on the device) and under a recovery code. The server only ever sees a slow hash of a sign-in half.
- Photos, videos and voice messages are encrypted on the device in 4 MB pieces. Photos are redrawn and videos repackaged first, which drops location and camera details.
- A new device gets your history from sealed copies only your account key opens.

## Layout

| | |
|---|---|
| `core/` | The app without the screen: accounts, encryption, chats, files |
| `app/` | The web app (Svelte), including the woven carbon background (`app/src/carbon.js`) |
| `server/` | Fastify and PostgreSQL. Stores sealed messages and files, delivers them, and holds who's in which chat |
| `admin/` | The back office for reports, bans and invites. Only ever served on a private network |
| `test/` | Unit and attack tests (`npm test`), and browser journeys (`node test/browser.mjs chromium`) |
| `deploy/` | systemd unit, nginx config and `deploy.sh` |

## Running it

Needs Node 22 and PostgreSQL.

```sh
npm ci
DATABASE_URL=postgres://… SERVER_SECRET=… ORIGIN=http://localhost:5173 node server/server.mjs
npx vite --config app/vite.config.js
```

`npm test` expects a `<DATABASE_URL>_test` database it can wipe.
