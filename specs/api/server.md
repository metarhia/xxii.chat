# Server API

Files: `application/api`. `?` marks an optional argument. Error codes are in
[errors.md](errors.md), limits in [docs/operations/configuration.md](../../docs/operations/configuration.md).

## auth: sign-in

| Method         | Arguments                         | Result                                                                                                |
| -------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `challenge`    | `{ protocol: 1, suite, origin }`  | `{ protocols, suite, challenge, ttl }`; needs an established endpoint session                         |
| `authenticate` | `{ response }`, text up to 64 KiB | the principal: `userId`, `deviceId`, `sessionId`, `perms`, `head`, `currentHead`, `stale`, `admin`, … |
| `session`      |                                   | `{ authenticated: false }` or `{ authenticated: true, …principal }`                                   |

`suite` is `xxii-md-v1`. The response is signed by the device and bound to
this connection's Metacom session, so it is useless on another connection. It
may carry membership events the node has not seen (at most 64).

## presence and signal

| Method              | Arguments                                         | Result                                                                  |
| ------------------- | ------------------------------------------------- | ----------------------------------------------------------------------- |
| `presence/announce` | `{ peer, nick, status }`, `peer` = own `deviceId` | list of peers, or `false`                                               |
| `presence/list`     |                                                   | `[{ peer, userId, nick, status, seen }]`                                |
| `signal/send`       | `{ message }`, Metacom RTC envelope               | `true` if delivered to an online device                                 |
| `signal/private`    | `{ message }`                                     | `true`; only between devices of one account or an accepted conversation |

`status` is `online`, `away` or `offline`. Private routes live 30 s and are
limited to 256 frames per 10 s per connection.

## call

| Method          | Arguments                                                                                             | Result                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `start`         | `{ chat, endpoint, nick, title?, policy? }`                                                           | `{ state, token }`; `call/exists` if the chat has a call              |
| `join`          | `{ call, endpoint, nick, token?, handoff?, resume?, chat?, host?, started? }`                         | `{ status: 'joined', state }` or `{ status: 'lobby' }`                |
| `leave`         | `{ call, endpoint }`                                                                                  | `true`                                                                |
| `end`           | `{ call }`                                                                                            | `true`; admins only                                                   |
| `decline`       | `{ call }`                                                                                            | `true`; the person who is being called                                |
| `active`        | `{ call?, token? }`                                                                                   | `[{ call, chat, count, started, policy, locked, kind, full, admin }]` |
| `ping`          | `{ call, endpoint }`                                                                                  | `true`; silence of 30 s removes the participant                       |
| `update`        | `{ call, endpoint, mic?, camera?, screen?, windowShare?, recording?, optOut?, live?, hand?, title? }` | `true`                                                                |
| `signal`        | `{ call, from, to, message }`, up to 64 KiB                                                           | `true`                                                                |
| `link`          | `{ call, rotate? }`                                                                                   | `{ token }`; admins only                                              |
| `admit`, `deny` | `{ call, endpoint }`                                                                                  | `true`; admins only                                                   |
| `host`          | `{ call, action, target?, value? }`                                                                   | `true`; admins only                                                   |
| `handoff`       | `{ call, endpoint, target? }`                                                                         | without `target`: `[{ deviceId, name }]`; with it: `true`             |

`policy`: `open` (anyone), `link` (token joins, others wait; default),
`approval` (everyone waits). `host` actions: `mute`, `unmute`, `stopCamera`,
`stopScreen` (requests to the person), `remove`, `promote`, `demote`, `stage`,
`joinBackstage`, `lowerHand`, `lowerHands`, `muteAll`, `lock`, `unlock`,
`policy`, `spotlight`.

`state`: `{ call, chat, kind, title, started, version, policy, locked,
joinBackstage, host, admins, spotlight, participants, lobby }`. `version`
grows with each change; `lobby` is empty for people who are not admins.
A participant has `endpoint, peer, nick, joined, admin, mic, camera, screen,
windowShare, hand, recording, optOut, stage, live, title`.

`join` with `resume: true` restores a call the server has forgotten; only
the host can do it.

## pairing: link a device

The node is only a mailbox. It never sees the secret or the membership in
clear text.

| Method     | Arguments                                                  | Result                               |
| ---------- | ---------------------------------------------------------- | ------------------------------------ |
| `create`   | `{ id, method, ttl?, withCode? }`, signed in               | `{ id, method, code, ttl }`          |
| `join`     | `{ id }` or `{ code }`                                     | `{ id, method, ttl }`                |
| `exchange` | `{ id, seq, text }`, text up to 16 KiB, `seq` without gaps | `{ seq }`                            |
| `confirm`  | `{ id }`, only the inviting device                         | `{ id, ttl }`                        |
| `cancel`   | `{ id }`                                                   | `{ id }`                             |
| `status`   | `{ id }`                                                   | `{ id, role, state, ttl, messages }` |

`method`: `qr`, `link`, `code`, `fingerprint`. `state`: `waiting`, `joined`,
`committed`. `ttl` is 1 to 30 minutes, 5 by default.

## protected: encrypted records on the node

Works only with `XXII_PERSIST_PRIVATE_CIPHERTEXT=1`; check with `status`.

| Method          | Arguments                                          | Result                                                                                           |
| --------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `status`        |                                                    | `{ persist }`                                                                                    |
| `push`          | `{ scope, ops?, envelopes? }`, up to 64 each       | `{ ops, envelopes, head, envelopeHead }`; one status per item: `stored`, `duplicate`, `rejected` |
| `pull`          | `{ scope, after?, limit?, envelopesAfter?, ack? }` | `{ records, envelopes, head, horizon, envelopeHead, acks }`                                      |
| `subscribe`     | `{ scope }`                                        | `{ source, head, envelopeHead }`, then `protected/head` events                                   |
| `prune`         | `{ scope }`, managing device, personal scope only  | `{ horizon, bytes }`; refused unless a checkpoint covers every record                            |
| `history`       | `{ after?, limit?, user? }`                        | `{ head, total, events, genesis? }`: membership of oneself or a contact                          |
| `announce`      | `{ events }`, up to 64                             | `{ head, learned, conflict }`                                                                    |
| `members`       |                                                    | `{ head }`, then `protected/membership` events                                                   |
| `request`       | `{ text, proof }`                                  | `{ status: 'stored' \| 'duplicate' }`: ask for a conversation                                    |
| `accept`        | `{ text, proof }`                                  | the same: accept a request                                                                       |
| `admit`         | `{ request, accept, from, to }`                    | the same: bring an accepted conversation to this node                                            |
| `drop`          | `{ conversation }`                                 | `{ status: 'dropped' }`: only while it is not accepted                                           |
| `conversations` | `{ after? }`                                       | `{ items: [{ conversation, request, accept }], total }`, 64 per page                             |

Within a single `push`, an exact repeat of an accepted operation gets
`duplicate` and the sequence number of its first occurrence. Reusing the
same device and operation id for different bytes gives `protected/conflict`.
An identical envelope also takes only one position. The reply follows the
input order in each list.

## blob: encrypted files on the node

| Method     | Arguments                                            | Result                                               |
| ---------- | ---------------------------------------------------- | ---------------------------------------------------- |
| `have`     | `{ scope, ids }`                                     | `{ ids }`: those that are stored                     |
| `list`     | `{ scope, after?, limit? }`                          | `{ ids, next, total, bytes }`                        |
| `remove`   | `{ scope, ids }`                                     | `{ removed }`                                        |
| `transfer` | `{ mode: 'read' \| 'write', scope, id, reference? }` | `{ token, reference }`, or `{ status: 'duplicate' }` |
| `transfer` | `{ mode: 'release', reference, token }`              | `true` or `false`                                    |

The token is used with the `globalstorage` unit below.

## hosting: channels of the node

| Method      | Arguments                                                    | Result                                                                                  |
| ----------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `catalogue` | `{ entity: 'chat' \| 'feed', after?, limit? }`               | `{ resources: [{ id, scope, entity, name, icon, description, selected }], cursor }`     |
| `select`    | `{ scope, selected }`                                        | `{ scope, selected, writable }`                                                         |
| `create`    | `{ scope, fields: { name, icon?, description?, created? } }` | `{ scope, record: { id, entity, value } }`                                              |
| `configure` | `{ scope, enabled }`, operators only                         | `{ scope, enabled }`                                                                    |
| `grant`     |                                                              | a token for synchronizing the selected channels                                         |
| `peer`      | `{ device, scopes, attachment? }`                            | `{ version, device, userId, send, receive, scopes }` or `null`: approve a peer exchange |

## globalstorage: synchronization and binaries

Registered by the library, not by API files. Every call needs a token from
`hosting/grant` or `blob/transfer`.

| Methods                                             | Purpose                                 |
| --------------------------------------------------- | --------------------------------------- |
| `boundary`, `exportPage`, `importPage`, `confirmed` | Exchange of records by journal position |
| `manifest`, `readRanges`                            | Read a binary by ranges                 |
| `prepare`, `writeRanges`, `finish`                  | Write a binary, resumable               |
| `editing`                                           | Edit registrations and reservations     |
| `anchor`                                            | Audit checkpoint of the parent          |
| `release`                                           | Give a token back                       |

Protocol and arguments:
[GlobalStorage reference](../../docs/libs/reference/globalstorage/README.md).

## Other units

| Method              | Arguments                                                | Result                                                                                     |
| ------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `ice/servers`       | `{ host }`                                               | `RTCIceServer[]`; TURN only for an announced device                                        |
| `stream/whip`       | `{ call, endpoint, action: 'offer', url, token?, sdp }`  | `{ status, sdp, location, links }`; 30 per minute                                          |
| `stream/whip`       | `{ call, endpoint, action: 'delete', location, token? }` | `{ status }`                                                                               |
| `video/announce`    | `{ room, peer, host }`, room = 64 hex                    | `{ peers, iceServers }` or `null`                                                          |
| `video/signal`      | `{ room, from, to, message }`                            | `true` or `false`                                                                          |
| `video/leave`       | `{ room, peer }`                                         | `true` or `false`                                                                          |
| `nodeinfo/describe` | `{ endpoint?, nonce? }`, signed in                       | `{ endpoint, parent }`; with a nonce also `replica`, `sessionId`, `publicKey`, `signature` |
| `nodepeer/admit`    | `{ origin, authorization, scopes }`, a child node        | `{ endpoint, parent, session, replica, scopes, lease }`                                    |
| `system/introspect` | list of units                                            | units and methods                                                                          |

## HTTP

| Path                | Answer                                        |
| ------------------- | --------------------------------------------- |
| `/`                 | The shell page                                |
| `/watch.html`       | The page for shared videos                    |
| `/manifest.json`    | Version and PWA manifest; a good health check |
| `/.release-v8.json` | Release id and SHA-256 of each shell file     |
| `/api`              | RPC over HTTP POST and the WebSocket upgrade  |

Inside the browser the worker also answers `/recordings/<id>/<file>`, protected
file and studio asset addresses; these never reach the node.
