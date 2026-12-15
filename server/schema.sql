-- deadp0et messenger. Everything in a column commented "sealed" was encrypted on someone's device.
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handle        text UNIQUE NOT NULL CHECK (handle ~ '^[a-z0-9_]{3,24}$'),
  salt          bytea NOT NULL,          -- for the password stretch that runs on the device
  auth_hash     text NOT NULL,           -- scrypt of the sign-in half; the unlocking half never gets here
  rec_hash      text NOT NULL,           -- same, for the recovery code
  account_pub   bytea NOT NULL,          -- the key that vouches for this person's devices
  wrapped       bytea NOT NULL,          -- sealed: account key under the password
  rec_wrapped   bytea NOT NULL,          -- sealed: account key under the recovery code
  used_bytes    bigint NOT NULL DEFAULT 0,
  banned_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS retired_handles (handle text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS devices (
  id          uuid PRIMARY KEY,          -- chosen by the device and signed by its owner's account key
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  bytea PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id   uuid REFERENCES devices(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS people (      -- one row per direction
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state     text NOT NULL CHECK (state IN ('asked','friends','blocked')),
  at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, other_id), CHECK (user_id <> other_id)
);
CREATE INDEX IF NOT EXISTS people_other ON people(other_id);
CREATE TABLE IF NOT EXISTS chats (
  id          text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{32}$'),   -- also the encryption group's id
  kind        text NOT NULL CHECK (kind IN ('direct','group')),
  pair        text UNIQUE,               -- direct chats: the two user ids, sorted
  epoch       bigint NOT NULL DEFAULT 0,
  group_info  bytea NOT NULL,            -- public half of the group's state, for a member's new device
  pruned_to   bigint NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS chat_members (
  chat_id  text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role     text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member')),
  joined   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX IF NOT EXISTS chat_members_user ON chat_members(user_id);
CREATE TABLE IF NOT EXISTS log (
  seq        bigserial PRIMARY KEY,
  chat_id    text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  epoch      bigint NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('message','commit')),
  device_id  uuid,
  cid        text,                       -- so a retried send lands once
  body       bytea NOT NULL,             -- sealed
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS log_chat ON log(chat_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS log_one_commit ON log(chat_id, epoch) WHERE kind = 'commit';
CREATE UNIQUE INDEX IF NOT EXISTS log_once ON log(chat_id, device_id, cid) WHERE cid IS NOT NULL;
CREATE TABLE IF NOT EXISTS cursors (
  chat_id    text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  device_id  uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  seq        bigint NOT NULL DEFAULT 0,
  at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, device_id)
);
CREATE TABLE IF NOT EXISTS key_packages (
  ref         bytea PRIMARY KEY,
  device_id   uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  body        bytea NOT NULL,            -- public
  last_resort boolean NOT NULL DEFAULT false,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS key_packages_device ON key_packages(device_id);
CREATE TABLE IF NOT EXISTS welcome_bodies (id bigserial PRIMARY KEY, chat_id text NOT NULL REFERENCES chats(id) ON DELETE CASCADE, seq bigint NOT NULL, body bytea NOT NULL);  -- sealed
CREATE TABLE IF NOT EXISTS welcomes (
  id          bigserial PRIMARY KEY,
  body_id     bigint NOT NULL REFERENCES welcome_bodies(id) ON DELETE CASCADE,
  device_id   uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  ref         bytea NOT NULL
);
CREATE INDEX IF NOT EXISTS welcomes_device ON welcomes(device_id);
CREATE TABLE IF NOT EXISTS vault (         -- each person's own history, sealed with their account key
  id       bigserial PRIMARY KEY,
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id  text NOT NULL,
  seq      bigint NOT NULL,
  body     bytea NOT NULL,                 -- sealed
  UNIQUE (user_id, chat_id, seq)
);
CREATE INDEX IF NOT EXISTS vault_page ON vault(user_id, chat_id, id);
CREATE TABLE IF NOT EXISTS vault_kv (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key      text NOT NULL CHECK (length(key) <= 80),
  body     bytea NOT NULL,                 -- sealed
  at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS files (
  id        text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{32}$'),
  user_id   uuid REFERENCES users(id) ON DELETE CASCADE,
  chat_id   text NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  bytes     bigint NOT NULL,
  pieces    integer NOT NULL,
  done      boolean NOT NULL DEFAULT false,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS files_user ON files(user_id);
CREATE INDEX IF NOT EXISTS files_chat ON files(chat_id);
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS invites (code text PRIMARY KEY, left_ integer NOT NULL CHECK (left_ >= 0), note text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS reports (       -- what was reported is kept on disk, outside the backups; this row only says that it exists
  id         text PRIMARY KEY CHECK (id ~ '^[0-9a-f]{32}$'),
  about      text NOT NULL,                -- usernames, not links: a report outlives a deleted account
  by_        text NOT NULL,
  reason     text NOT NULL,
  closed_at  timestamptz,
  outcome    text,
  keep       boolean NOT NULL DEFAULT false, -- hold for a year rather than 30 days
  bytes      bigint NOT NULL DEFAULT 0,       -- held on disk, counted towards the total
  at         timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS bytes bigint NOT NULL DEFAULT 0;
