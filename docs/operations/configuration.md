# Configuration

Settings are environment variables and files in `application/config`.
Impress reads `<name>.js`, then `<name>.<MODE>.js` over it, for example
`log.test.js` with `MODE=test`. A changed config file needs a restart.

## Environment variables

### Ports, host and TLS

| Variable               | Default     | Meaning                                                                            |
| ---------------------- | ----------- | ---------------------------------------------------------------------------------- |
| `XXII_PORT`            | `8000`      | Web and API port                                                                   |
| `XXII_BIND_HOST`       | `0.0.0.0`   | API interface and default for the STUN/TURN listener                               |
| `XXII_API_TLS`         | off         | `1` serves HTTPS directly with certificates from `application/cert/<folder>/`      |
| `XXII_API_DOMAINS`     | `localhost` | Names for TLS, separated by commas                                                 |
| `XXII_TRUSTED_PROXIES` | empty       | Reverse proxies in front of the API, addresses or CIDR ranges, separated by commas |
| `MODE`                 | `prod`      | Config suffix; `test` runs the application tests                                   |

Impress counts calls in flight by signed-in account or by
[address](../../specs/api/server.md#limits-by-address) for anonymous
clients: up to 64 of all units together, and up to 16 of each range method.
Visitors behind a proxy that `XXII_TRUSTED_PROXIES` does not list share one
count, and all video guests behind it count as one address and share its 40
TURN allocations. A node that needs more sets `client` in
`config/services.js`. Sign-in and admission also have address limits. List
only the reverse proxies you operate in `XXII_TRUSTED_PROXIES`. Metacom
follows `X-Forwarded-For` from the trusted end of the chain. Otherwise it
uses the socket address.

### Data and storage

| Variable                       | Default            | Meaning                                                         |
| ------------------------------ | ------------------ | --------------------------------------------------------------- |
| `XXII_DATA`                    | `application/data` | Data directory; the database is in `globalstorage` inside it    |
| `XXII_STORAGE_CACHE`           | `64`               | Records kept in memory                                          |
| `XXII_STORAGE_RECENT_SEGMENTS` | library default    | Sets journal entry and byte budgets in units of 64 entries      |
| `XXII_STORAGE_SEGMENT_BYTES`   | `65536`            | Bytes per segment; used only with the variable above            |
| `XXII_STORAGE_RECENT_AGE_MS`   | library default    | Journal age                                                     |
| `UV_THREADPOOL_SIZE`           | `64`               | Threads of Node.js for files; set by `server.js` when not named |

The journal budgets apply to recent record changes. Chat history has no
age or entry count limit. Allow for the full lists and monitor free space.

### Access to the node

| Variable           | Default   | Meaning                                                                                         |
| ------------------ | --------- | ----------------------------------------------------------------------------------------------- |
| `XXII_NODE_ACCESS` | `private` | `public` lets accounts read open chats and feeds before acceptance; other values mean `private` |
| `XXII_NODE_ADMINS` | empty     | Account ids of administrators, separated by commas                                              |

Before opening a node, [sign in each administrator](README.md#first-start).
Listed accounts are served automatically, but nobody can add one to a chat
or group before its first sign-in here. Only their managing devices can
decide requests, list chats in the catalogue, endorse period keys and
sign a restart of history. A private node logs a warning if the list is
empty. Other accounts request service under **Settings → Node access**.

**Public readers and file links.** On a public node any signed-in account
can read open chats and feeds. A file link works without sign-in on a
public node. A private node requires service for that link. A link grants
access to a file and the parts uploaded under the same operation while
the owner's personal entry holds the file. An account can keep 512 links.
The node checks the link on every range. Revoking it ends access through it.

The public visitor limit is 16 connections per
[address](../../specs/api/server.md#limits-by-address). Anonymous file
readers share 16 transfers in total, at most 4 per address. A video room
requires a valid file link or access to the open entry holding the file.
On first admission `video/announce` supplies ICE servers for that room.
Unserved viewers get at most 4 rooms per connection and 2 places per
address in a room, and those of one address share its 40 TURN allocations on
each listener.

**Guests from another node.** An accepted direct contact can sign in
for that chat on either access mode. A guest can signal, submit its own
account's signed operations, check for exact copies, mark messages read,
upload files and call the contact. There is no guest history, catalogue,
presence list, download or TURN credential.

- Evidence and introductions share 64 calls per minute per address.
- Allow 4 guest sessions per visiting account, 32 per destination account
  and 1,024 on the node. They also count toward the sign-in limit.
  Disconnect or 30 minutes idle ends access.
- Each guest account gets 256 mesh signals per 10 seconds. Per minute
  it gets 128 appended texts, 128 `chats/have` calls, 128 `chats/mark`
  calls and 3 rings. Each destination gets eight times each rate.

See [two-node chats](../../specs/features/chat/two-nodes.md).

### Calls, STUN, TURN and streaming

| Variable                    | Default | Meaning                                                    |
| --------------------------- | ------- | ---------------------------------------------------------- |
| `XXII_ICE_PORT`             | `3478`  | STUN and TURN, UDP and TCP                                 |
| `XXII_ICE_BIND_HOST`        | empty   | Local IP for the STUN/TURN listener and UDP relay sockets  |
| `XXII_TURN_SECRET`          | empty   | Secret for TURN credentials. Empty disables built-in TURN  |
| `XXII_TURN_PUBLIC_ADDRESS`  | empty   | Numeric public address for relays; needed behind NAT       |
| `XXII_TURN_TLS_PORT`        | off     | TLS on 127.0.0.1 for `localhost` and `127.0.0.1`           |
| `XXII_TURN_PRIVATE_PEERS`   | `false` | `true` lets relays reach private addresses. Only for tests |
| `XXII_CALL_TIMEOUT_MS`      | `30000` | Silence after which a participant is removed               |
| `XXII_STREAM_ALLOW_HTTP`    | `false` | `true` allows WHIP over HTTP to loopback. Only for tests   |
| `XXII_STREAM_ALLOW_PRIVATE` | `false` | `true` allows WHIP to private addresses. Only for tests    |

For a loopback WHIP test over HTTP, set both `XXII_STREAM_ALLOW_HTTP`
and `XXII_STREAM_ALLOW_PRIVATE` to `true`. The first enables the scheme.
The second permits the loopback address. Loopback is `localhost`, names
under `.localhost`, `127.0.0.0/8` and `[::1]`.

With `XXII_ICE_BIND_HOST` unset or empty, the STUN/TURN listener follows
`XXII_BIND_HOST` and UDP relay sockets use the wildcard address. The optional
TURN over TLS listener always uses loopback. MetaIce splits the UDP
relay range between the enabled provider threads. With a secret, a
served device gets TURN credentials after `presence/announce`. The node
stores revocations of credentials and sends them to these threads. Each
participant uses their own node for ICE. **Force relay** needs TURN.

The node and its TURN threads share `credentialTtl` in
`application/config/metaice.js` (86,400 seconds). Upgrade the issuer and
relay together when moving to MetaIce's `expiry:peer:ttl` usernames.
The new relay refuses older usernames and lifetimes above its maximum.
Browsers need fresh credentials after the upgrade. If you change the
maximum, rotate `XXII_TURN_SECRET` on all servers together.

A group call link is for an eligible reader of that chat. Under `link`,
a token skips the lobby. Under `approval`, even a token holder waits.
Under `open`, eligible readers can join directly. Call administrators
bypass the lobby and are the only people admitted while locked.

Calls across nodes ring the contact's devices on the
callee's node. They have no lobby, link, handoff or resume.

### Tests

| Variable                   | Default                  | Meaning                                                     |
| -------------------------- | ------------------------ | ----------------------------------------------------------- |
| `CHROME_BIN`               | `/usr/bin/google-chrome` | Browser for browser and media tests                         |
| `XXII_BROWSER_CONCURRENCY` | 2 browser, 1 media       | Parallel files. Live browser tests always run one at a time |
| `XXII_ATTACHMENT_MB`       | `50`                     | File size in MiB in `test/multi-device-chat.js`             |

## Files in `application/config`

| File                          | Contents                                                                                                                                                                                  |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server.js`                   | Thread groups: `api` (owner of the storage), `rtc`, optional `turnTls`                                                                                                                    |
| `accounts.js`                 | Account events, founding lists of up to 64 events, stock of 32, subscription limits                                                                                                       |
| `guests.js`                   | Guest sessions and rates above, up to 1,024 unpaired foreign account lists                                                                                                                |
| `auth.js`                     | `origins` (public origins that a sign-in may name), challenge 30 s, 4 open per connection, 8 per address, 8 failures, 4 096 sessions, idle 30 min                                         |
| `pairing.js`                  | Lifetime 5 min (1 to 30), 256 sessions, 4 per account, 2 per connection, 30 joins per minute and source, 3 attempts per session                                                           |
| `protected.js`                | 64 live invitations per account for 7 days, 64 pending requests each way, 64 pairs per page                                                                                               |
| `blobs.js`                    | Up to 16 MiB + 64 KiB per blob, 256 transfers in 256 MiB, 16 per account in 64 MiB, 16 waiting up to 4 s, grants for 2 min                                                                |
| `chats.js`                    | 64 texts per append, 128 entries and 1 MiB per page, 1 GiB disk reserve, unfinished uploads expire after a day                                                                            |
| `periods.js`                  | Hashes of periods: 600 calls a minute per account, pages of 64, signing key `xxii-periods`, a check a day in steps of 256 lists 10 s apart                                                |
| `admission.js`                | Access mode, administrators, download 30 days after withdrawal, 20 requests per hour and address, 1 024 waiting, a quarter of them per address, 16 public visitor connections per address |
| `call.js`                     | 8 people, 6 cameras, 2 screens, lobby 20, 3 calls per host, ring 45 s, 100 signals/s and 10 updates/s per endpoint, group policy `link`                                                   |
| `metaice.js`                  | Host, ports, relay range 49160 to 51159, realm, credential lifetime 24 h, 40 allocations per listener for a served device or guest address, 5 Mbit/s per relay, external ICE servers      |
| `stream.js`                   | WHIP relay: 10 s, body 64 KiB                                                                                                                                                             |
| `services.js`                 | Range reads and writes each have 180 s, 16 per account or anonymous address, 256 running and 256 waiting up to 15 s. Shutdown grace 2.5 s                                                 |
| `network.js`                  | Request 5 s, 1,000 running and 2,000 waiting up to 3 s                                                                                                                                    |
| `lifecycle.js`                | Start 30 s, stop 5 s, watch 1 s, test 60 s                                                                                                                                                |
| `workers.js`                  | 2 pool workers                                                                                                                                                                            |
| `log.js`                      | File and console logging. Keep files for 100 days by default, 10 with `log.debug.js` and 1 with `log.test.js`                                                                             |
| `cache.js`                    | Static files in memory up to 10 MB each                                                                                                                                                   |
| `scheduler.js`, `sessions.js` | Impress settings that XXII.chat does not use itself                                                                                                                                       |

## Rules

- Put secrets in the environment, never in files of the repository.
- Name at least one administrator in `XXII_NODE_ADMINS`. Without one nobody
  can accept accounts on the node.
- For a public node, configure a name with a certificate, `auth.origins`,
  `XXII_TURN_SECRET` for TURN and `XXII_TURN_PUBLIC_ADDRESS` behind NAT.
- `grace` in `services.js` must stay below `stop` in `lifecycle.js`.
- Exactly one group has `owner: true`, with one port entry.
- `transfers` and `account` of `blobs.js` match the limits of
  `readRanges` and `writeRanges` in `services.js`. `memory` is what files in
  transit may take: a transfer counts its size up to 16 MiB for
  GlobalStorage and up to 2 MiB for the Metacom stream.

## Settings of a browser

People change them in Settings. They live in the installation's storage:
appearance, notifications, call and recording defaults, ICE servers, lock
policy. Portable ones also synchronize between the account's devices
(`personal-registry.js` lists which).
