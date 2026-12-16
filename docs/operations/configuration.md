# Configuration

Settings are environment variables and files in `application/config`.
Impress reads `<name>.js`, then `<name>.<MODE>.js` over it, for example
`log.test.js` with `MODE=test`. A changed config file needs a restart.

## Environment variables

### Ports, host and TLS

| Variable           | Default     | Meaning                                                                       |
| ------------------ | ----------- | ----------------------------------------------------------------------------- |
| `XXII_PORT`        | `8000`      | Web and API port                                                              |
| `XXII_BIND_HOST`   | all         | API interface and default for the STUN/TURN listener                          |
| `XXII_API_TLS`     | off         | `1` serves HTTPS directly with certificates from `application/cert/<folder>/` |
| `XXII_API_DOMAINS` | `localhost` | Names for TLS, separated by commas                                            |
| `MODE`             | `prod`      | Config suffix; `test` runs the application tests                              |

### Data and synchronization

| Variable                          | Default            | Meaning                                                            |
| --------------------------------- | ------------------ | ------------------------------------------------------------------ |
| `XXII_DATA`                       | `application/data` | Data directory; the database is in `globalstorage` inside it       |
| `XXII_PERSIST_PRIVATE_CIPHERTEXT` | off                | `1` keeps encrypted private records and files for offline delivery |
| `XXII_STORAGE_CACHE`              | `64`               | Records kept in memory                                             |
| `XXII_STORAGE_RECENT_SEGMENTS`    | library default    | Journal length in segments of 64 entries                           |
| `XXII_STORAGE_SEGMENT_BYTES`      | `65536`            | Bytes per segment; used only with the variable above               |
| `XXII_STORAGE_RECENT_AGE_MS`      | library default    | Journal age                                                        |

A shorter journal saves space. A client that was away longer than the journal
reaches reconciles its whole inventory instead of the last changes.

### Hosting and nodes

| Variable                 | Default               | Meaning                                                                                                      |
| ------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `XXII_HOSTED`            | `hosted:chat:general` | Scopes approved from the start, separated by commas                                                          |
| `XXII_HOSTING_OPERATORS` | empty                 | Device ids that may host channels, used when `operatorDeviceIds` in `hosting.js` is empty                    |
| `XXII_NODE_ORIGIN`       | empty                 | Public origin of this node; needed for child nodes                                                           |
| `XXII_NODE_PEERS`        | empty                 | JSON: child origin → `{ token, scopes, checkpoint? }`                                                        |
| `XXII_PARENT_ORIGIN`     | empty                 | Parent node                                                                                                  |
| `XXII_PARENT_TOKEN`      | empty                 | Token the parent gave to this node. Secret                                                                   |
| `XXII_PARENT_SCOPES`     | empty                 | Scopes to mirror, separated by commas                                                                        |
| `XXII_PARENT_CHECKPOINT` | empty                 | JSON pin of the parent's checkpoint issuer: `chain`, `signer`, `publicKey`                                   |
| `XXII_PARENT_RECOVERY`   | empty                 | JSON approval of a replaced parent history: `endpoint`, `replica`, `previous`, `candidate`. Remove after use |

### Calls, STUN, TURN and streaming

| Variable                    | Default | Meaning                                                          |
| --------------------------- | ------- | ---------------------------------------------------------------- |
| `XXII_ICE_PORT`             | `3478`  | STUN and TURN, UDP and TCP                                       |
| `XXII_ICE_BIND_HOST`        | empty   | Local IP for the STUN/TURN listener and UDP relay sockets        |
| `XXII_TURN_SECRET`          | empty   | Shared secret for TURN credentials; empty turns TURN off. Secret |
| `XXII_TURN_PUBLIC_ADDRESS`  | empty   | Numeric public address for relays; needed behind NAT             |
| `XXII_TURN_TLS_PORT`        | off     | TURN over TLS on 127.0.0.1, for the name `localhost`             |
| `XXII_TURN_PRIVATE_PEERS`   | `false` | `true` lets relays reach private addresses. Only for tests       |
| `XXII_CALL_TIMEOUT_MS`      | `30000` | Silence after which a participant is removed                     |
| `XXII_STREAM_ALLOW_HTTP`    | `false` | `true` allows WHIP over HTTP to loopback. Only for tests         |
| `XXII_STREAM_ALLOW_PRIVATE` | `false` | `true` allows WHIP to private addresses. Only for tests          |

With `XXII_ICE_BIND_HOST` unset or empty, the STUN/TURN listener follows
`XXII_BIND_HOST` and UDP relay sockets use the wildcard address. The optional
TURN over TLS listener always uses loopback.

### Tests

| Variable                   | Default                  | Meaning                                         |
| -------------------------- | ------------------------ | ----------------------------------------------- |
| `CHROME_BIN`               | `/usr/bin/google-chrome` | Browser for browser and media tests             |
| `XXII_BROWSER_CONCURRENCY` | 2 browser, 1 media       | Test files at the same time                     |
| `XXII_ATTACHMENT_MB`       | `50`                     | Size of the file in `test/multi-device-chat.js` |

## Files in `application/config`

| File                                      | Contents                                                                                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server.js`                               | Thread groups: `api` (owner of the storage), `rtc`, optional `turnTls`                                                                              |
| `auth.js`                                 | `origins` (public origins that a sign-in may name), challenge lifetime 30 s, 16 attempts and 8 failures per connection, 4 096 sessions, idle 30 min |
| `pairing.js`                              | Lifetime 5 min (1 to 30), 256 sessions, 4 per account, 2 per connection, 30 joins per minute and source, 3 attempts per session                     |
| `protected.js`                            | Record 70 000 bytes, batch 64, page 128, 65 536 records and 64 MiB per scope, files 16 MiB each and 8 GiB per scope, 2 048 operations per minute    |
| `hosting.js`                              | Approved scopes and operator devices                                                                                                                |
| `call.js`                                 | 8 people, 6 cameras, 2 screens, lobby 20, 3 calls per host, ring 45 s, 100 signals/s, 10 updates/s, default policy `link`                           |
| `metaice.js`                              | Host, ports, relay range 49160 to 49359, realm, credential lifetime 24 h, 10 allocations per peer, 5 Mbit/s per relay, external ICE servers         |
| `stream.js`                               | WHIP relay: 10 s, body 64 KiB                                                                                                                       |
| `nodeinfo.js`, `node-peer.js`             | Node origin, parent and children, from the environment                                                                                              |
| `services.js`                             | Limits of registered units: range reads and writes 180 s, 8 per client, 32 at once; shutdown grace 2.5 s                                            |
| `network.js`                              | Request 5 s, queue 1 000 running and 2 000 waiting                                                                                                  |
| `lifecycle.js`                            | Start 30 s, stop 5 s, watch 1 s, test 60 s                                                                                                          |
| `workers.js`                              | 2 pool workers                                                                                                                                      |
| `log.js`                                  | Files and console, kept 100 days (`test` 1, `debug` 10)                                                                                             |
| `cache.js`                                | Static files in memory: 50 MB in all, 10 MB per file                                                                                                |
| `scheduler.js`, `scale.js`, `sessions.js` | Impress settings that XXII.chat does not use itself                                                                                                 |

## Rules

- Put secrets in the environment, never in files of the repository.
- A public node sets: a name with a certificate, `XXII_NODE_ORIGIN`,
  `auth.origins`, `XXII_TURN_SECRET` and `XXII_TURN_PUBLIC_ADDRESS`.
- `grace` in `services.js` must stay below `stop` in `lifecycle.js`.
- Exactly one group has `owner: true`, with one port entry.
- Raising a limit of `protected.js` also raises what one account can make a
  node store.

## Settings of a browser

People change them in Settings. They live in the installation's storage:
appearance, notifications, call and recording defaults, ICE servers, lock
policy. Portable ones also synchronize between the account's devices
(`personal-registry.js` lists which).
