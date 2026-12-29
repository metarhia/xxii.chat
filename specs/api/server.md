# Server API

Files: `application/api`. `?` marks an optional argument. Error codes are in
[errors.md](errors.md), limits in the
[configuration reference](../../docs/operations/configuration.md).

## Limits of a connection

The node uses the defaults of Metacom and Impress:

| Limit                                                           | Value   | Beyond it                              |
| --------------------------------------------------------------- | ------- | -------------------------------------- |
| Text message, the JSON of one call                              | 4 MiB   | The connection closes                  |
| Text message before sign-in to a served account or as a guest   | 256 KiB | The connection closes                  |
| Binary message, one chunk of a stream                           | 16 MiB  | The connection closes                  |
| Binary message before sign-in to a served account or as a guest | 1 MiB   | The connection closes                  |
| Body of an HTTP request                                         | 4 MiB   | 413                                    |
| Body of an HTTP request without a session of the application    | 256 KiB | 413                                    |
| Calls at once of an account over all its devices, or an address | 64      | 429                                    |
| Silence of a client                                             | 10 s    | A ping, without an answer it is closed |

### Limits by address

Service limits count by account when signed in and by address otherwise.
Some count by address for everyone: sign-in, account events and recovery
reads, admission requests, joins of a pairing, and the connections,
video places and relays of accounts that the node does not serve. An
address is one IPv4 address or one IPv6 /64, because one visitor usually
holds a whole /64. An IPv4 address written as IPv6 counts as that IPv4
address, and all clients of an unknown address count as one. Behind a
proxy it is the address that a
[trusted proxy](../../docs/operations/configuration.md#ports-host-and-tls)
reports.

## auth: sign-in

| Method         | Arguments                                                   | Result                                                                                           |
| -------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `challenge`    | `{ protocol: 1, suite, origin, nonce? }`                    | `{ protocols, suite, challenge, ttl }`; needs an established endpoint session                    |
| `evidence`     | `{ conversation, userId, after, events, token?, request? }` | `true`                                                                                           |
| `authenticate` | `{ response }`, signed text up to 64 KiB                    | `{ userId, deviceId, kind, admin, sessionId, audience, administrator }` or the guest reply below |
| `session`      |                                                             | `{ authenticated: false }` or `{ authenticated: true, …principal }`                              |

`suite` is `xxii-md-v1`. `kind` is `full` or `storage`. `admin` identifies
the managing device of this account. `administrator` gives the separate
node role. `session` returns the same fields on an ordinary connection.
The node gives `ttl` in milliseconds. The device signs a response bound
to this connection's Metacom session. It may carry up to 64 membership
events the node has not seen. The node allows 4 open challenges per
connection, 8 per [address](#limits-by-address) and 256 in all.
A connection can obtain 16 challenges and make 8 failed attempts before
`auth/limit`. At most eight responses can be verified at once, both per
address and in total (`auth/busy`). The node allows 4 096 sessions
including guests. Ordinary sessions expire after 30 minutes idle.

### A guest of one direct chat

A fresh UUID `nonce` in `challenge` selects guest access on a separate
connection. The reply adds `node`, the signed [description](#other-units)
for `origin` with the challenge id as `sessionId`. This connection can
only challenge, send evidence, introduce or authenticate until sign-in.

`evidence` brings 1 to 16 signed account events after position `after`
(initially 0), up to 8 KiB each and 64 KiB together. Supply either a live
invitation token or the signed request's digest for this account and
conversation. Identical prefixes are harmless. The node verifies the
longest list separately from served accounts. A verified fork stops guest
access and key distribution. Local contacts can follow this list with
`account/subscribe` and `account/read` once asked or after acceptance.
Unused evidence expires with the invitation or pending request.

The signed response to the 30 s challenge includes
`guest: { conversation, peer, replica, seq, head }` and omits `events`.
The present full device must sign for this connection, node and latest
account head. Both parties must have accepted and the node must still
serve the destination. The reply contains only `{ sessionId }`.

The guest guard runs first, including for public methods and upload
grants. It admits only the following paths in this chat. Each handler
also checks its own operation. Handlers without guest support refuse it.

- `signal/send` for knocks and bound replies
- `chats/append`, `chats/have` and `chats/mark` for the guest's account
- `blob/transfer` for write or release and `globalstorage/prepare`,
  `writeRanges` and `finish` with a bound upload grant
- `call/start`, `join`, `signal`, `update`, `ping`, `leave` and `end` for the
  guest's own call and endpoint

There are 64 evidence and introduction calls together per
[address](#limits-by-address) per minute. Guest sessions have limits of 4
per account, 32 per destination and 1 024 in all. Disconnect, 30 minutes
idle, loss of service or device membership, blocking and removal end
access and revoke grants. A guest account gets 256 signals per 10 s and
128 appended texts, 128 `have` calls, 128 marks and 3 rings per minute.
Destination limits are eight times these.
See [A direct chat on two nodes](../features/chat/two-nodes.md).

## account: the list of devices

| Method         | Arguments                                         | Result                                                    |
| -------------- | ------------------------------------------------- | --------------------------------------------------------- |
| `append`       | `{ userId, events }`, 1 to 16 events              | `{ head }`                                                |
| `read`         | `{ userId, after?, limit?, scope? }`, limit ≤ 256 | `{ record, events: [{ seq, period, hash, text }], head }` |
| `subscribe`    | `{ userId, scope? }`                              | `{ userId, seq, head, number }`, then `account/head`      |
| `challenge`    | `{ userId, origin }`                              | `{ challenge, audience, expires }`                        |
| `recover-read` | `{ userId, challenge, sig, after?, limit? }`      | as `read`                                                 |

The list of an account is an entry list `account:<userId>` with the
events of `account-list.js`, kept as a ledger: each append names the head
it goes on, up to 16 events go in at once or none, and no entry is ever
erased. The node founds it from the events of the sign-in when the
account is accepted; `record` is its state without the pace.

- `append` takes events from a device of the account; a `recover` event
  also without a session, signed by the recovery key. An event that does
  not follow the head gives `entry/prior`. Each event except `remove` and
  `recover` takes one from a stock of 32 that grows by one a day. The
  node accepts up to 8 recoveries a day (`account/rate`).
- `read` and `subscribe` serve the account itself, the other side of an
  established or asked direct chat, a member of a chat that `scope` names
  with both, and whoever reads the list `scope` names, comments included,
  for an account that wrote in it; the right ends with the right to read.
  `read` also serves a present device of the list
  signed in as another account, as a device that was just paired is.
  Everyone else gets `account/missing`, as for an unknown account.
  Use `read` for the events after `subscribe`.
  A connection follows up to 1 024 accounts, with up to 4 096 connections
  per account (`account/rate`).
- `challenge` gives a recovery reader 16 random bytes for
  this connection and account, valid 60 s, bound to the audience of the
  origin. `recover-read` checks a signature by the recovery key of the
  list over `{ audience, challenge, userId }` with the purpose
  `account-read`; the same challenge and signature work for further
  pages until expiry or a new challenge on this connection. Malformed
  arguments give `account/invalid`. An unknown account, expired or replaced
  challenge or wrong signature gives `account/denied`.

Each event is at most 8 KiB. Appended events, recovery challenges and
recovery page requests share a limit of 64 per minute and
[address](#limits-by-address) (`account/rate`). Both read methods default
to `after: 0, limit: 256`.

## admission: whom the node serves

| Method     | Arguments                                  | Result                                                                              |
| ---------- | ------------------------------------------ | ----------------------------------------------------------------------------------- |
| `state`    |                                            | `{ access, state, administrator, note, reason, at, until }`                         |
| `request`  | `{ note? }`, up to 500 characters          | the same; only from `unknown`, otherwise the current state                          |
| `list`     | `{ after?, state? }`, administrators only  | `{ items: [{ userId, state, by, at, note, reason, history }], total }`, 64 per page |
| `accept`   | `{ userId, reason? }`, administrators only | the item; from `requested`, `refused` or `withdrawn`                                |
| `refuse`   | `{ userId, reason? }`, administrators only | the item; from `requested`                                                          |
| `withdraw` | `{ userId, reason? }`, administrators only | the item; from `accepted`                                                           |

`list` takes a zero-based offset `after` and an optional state filter.
A decision's `reason` is limited to 500 characters (`admission/invalid`).
`state` is `unknown`, `requested`, `accepted`, `refused` or `withdrawn`.
`access` is `public` or `private`. `until` is the end of the 30 days after a
withdrawal while the download right lasts, otherwise 0. An
[address](#limits-by-address) may ask 20 times an hour. After that
`admission/rate` gives the next time in `cause`. Up to 1 024 requests
wait, at most 256 from one address. Further requests give
`admission/busy`. Accounts in `XXII_NODE_ADMINS` are always `accepted`.
Only their managing device gets `administrator: true`. Refused and
withdrawn accounts cannot ask again. An administrator can accept them.
Every decision closes all sessions of the account with
`auth/closed { reason: 'admission' }`, then sends `admission/changed`; the
device signs in again at once.

`domain.admission.check` is the guard of the application
(`application.setGuard`). Impress calls it for every call of a client,
registered services and `system/introspect` included, before it checks the
parameters. For ordinary connections it takes one rule from the table
below. A method without a rule is refused with `admission/unknown`.
An account without sign-in gets
`auth/required`, a signed-in account without the right standing
`admission/required`.

| Rule     | Who passes                                                | Methods                                                                                                                                               |
| -------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| open     | everyone, also without sign-in                            | `auth/*`, `protected/introduce`, `account/append`, `challenge`, `recover-read`, `pairing/join`, `exchange`, `status`, `cancel`, `system/introspect`   |
| token    | everyone; the token that a method below issued decides    | `globalstorage/*`                                                                                                                                     |
| signed   | any signed-in account                                     | `admission/state`, `admission/request`, `nodeinfo/describe`                                                                                           |
| reader   | accepted; on a public node every signed-in account        | `chats/catalogue`, `periods/state`, `path`, `key`, `restarts`, `notice`, `subscribe`                                                                  |
| owner    | accepted, or withdrawn less than 30 days ago              | `account/read`, `account/subscribe`, `personal/index`, `personal/read`, `files/links`, `files/unlink`, `protected/conversations`                      |
| follower | as owner or reader                                        | `chats/heads`, `chats/subscribe`                                                                                                                      |
| chat     | reader for a `chat:open:` chat, otherwise owner           | `chats/read`, `find`, `state`, `keys`, `pins`, `authors`, `members`, `roster`, `files`, `periods/prove`                                               |
| transfer | `release`: everyone; `read`: as chat; `write`: served     | `blob/transfer`                                                                                                                                       |
| linked   | accepted; on a public node everyone, also without sign-in | `files/linked`, `video/announce`, `video/signal`, `video/leave`                                                                                       |
| served   | accepted accounts and administrators                      | other calls, presence, signals, ICE, WHIP, `chats/append`, `chats/have`, `chats/mark`, `blob/copy`, `files/link`, `pairing/create`, `pairing/confirm` |
| admin    | administrators                                            | `admission/list`, `accept`, `refuse`, `withdraw`, `chats/list`, `periods/clock`, `confirm`, `confirmations`, `endorse`, `restart`, `check`            |

On a public node, readers awaiting acceptance, link visitors and video
room visitors share 16 connections per [address](#limits-by-address). A
guest connection for a direct chat has no public reads, history, presence
list or downloads.

`domain.auth.require` takes a present device of the account list: `write`
needs a full device of an account the node serves, `read` takes a storage
device too. A withdrawn account keeps only `read`.

## presence and signal

| Method              | Arguments                                         | Result                                                |
| ------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| `presence/announce` | `{ peer, nick, status }`, `peer` = own `deviceId` | `true`, or `false` for a storage or foreign device    |
| `presence/list`     | `{ scope, after?, limit? }`, limit ≤ 256          | `{ devices: [{ peer, userId, nick, status }], next }` |
| `signal/send`       | `{ scope, to, data }`                             | `true` when delivered                                 |

`announce` clips `nick` to 32 characters and reports `away` only for
that exact status, otherwise `online`. `list` defaults to 256.

A scope is `account:<own userId>`, an established direct chat, or a chat
with a roster (`chat:ordinary:`, `chat:closed:`) of both
accounts; open chats and comments have none. `domain.chats.rights` decides,
so an account that leaves stops sharing.

- `list` pages the accounts of the scope by `userId`, up to 4 pages of
  members per call; `after` and `next` are user ids. A complete list
  watches the scope; a connection watches up to 256 scopes, the oldest
  goes first. A change of a device sends `presence/changed { scope }`
  within 1 s to the watchers that still share the scope.
- `signal/send` reaches the device `to` when both accounts share the
  scope and are served. A sender outside the scope gets `signal/scope`;
  a device that is offline or outside the scope gives the one answer
  `signal/offline`. `data` is a
  Metacom RTC frame from the sender to `to`, with an SDP of up to 64 KiB
  or a candidate of up to 2 KiB, or a mesh frame: a knock
  `{ protocol: 'xxii:mesh', kind: 'knock' }`, or a `refuse` with `code`
  (`signal/invalid`). A connection sends up to 256 frames per 10 s
  (`signal/rate`). The receiver gets `signal/message { scope, from,
userId, data }`.

## call

| Method          | Arguments                                                                                             | Result                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `start`         | `{ chat, endpoint, nick, title?, policy? }`                                                           | `{ state, token }`; `call/exists` if the chat has a call        |
| `join`          | `{ call, endpoint, nick, token?, handoff?, resume?, chat?, host?, started? }`                         | `{ status: 'joined', state }` or `{ status: 'lobby' }`          |
| `leave`         | `{ call, endpoint }`                                                                                  | `true`                                                          |
| `end`           | `{ call }`                                                                                            | `true`; admins only                                             |
| `decline`       | `{ call }`                                                                                            | `true`; the person who is being called                          |
| `active`        | `{ call? }`                                                                                           | `[{ call, chat, count, started, policy, locked, full, admin }]` |
| `ping`          | `{ call, endpoint }`                                                                                  | `true`; silence of 30 s removes the participant                 |
| `update`        | `{ call, endpoint, mic?, camera?, screen?, windowShare?, recording?, optOut?, live?, hand?, title? }` | `true`                                                          |
| `signal`        | `{ call, from, to, message }`, up to 64 KiB                                                           | `true`                                                          |
| `link`          | `{ call, rotate? }`                                                                                   | `{ token }`; admins only                                        |
| `admit`, `deny` | `{ call, endpoint }`                                                                                  | `true`; admins only                                             |
| `host`          | `{ call, action, target?, value? }`                                                                   | `true`; admins only                                             |
| `handoff`       | `{ call, endpoint, target? }`                                                                         | without `target`: `[{ deviceId, name }]`; with it: `true`       |

The default `policy` is `link`. People with the token join and others
wait. With `open` any eligible participant joins. With `approval` everyone
waits. The `host` actions are `mute`, `unmute`, `stopCamera`,
`stopScreen` (requests to the person), `remove`, `promote`, `demote`, `stage`,
`joinBackstage`, `lowerHand`, `lowerHands`, `muteAll`, `lock`, `unlock`,
`policy`, `spotlight`.

`state`: `{ call, chat, title, started, version, policy, locked,
joinBackstage, host, admins, spotlight, participants, lobby }`. `version`
grows with each change; `lobby` is empty for people who are not admins.
A lobby entry has `{ endpoint, peer, nick, knocked }`. A participant has
`{ endpoint, peer, nick, joined, admin, mic, camera, screen, windowShare,
hand, recording, optOut, stage, live, title }`.

`join` with `resume: true` restores a call the server has forgotten; only
the host can do it, under the limits of `start`. Outside direct chats the
call id is the opId of the `call` card and its `body.call`, a random
22-character base64url id that `start` gives; the host is the card's author
while the card is neither deleted nor ended. An endpoint is in
one call at a time: `start` or `join` of another call leaves the first. One
account takes at most 2 seats in a lobby.

`chat` is the scope of a direct chat or of a `chat:` list, and the rights
of `domain.chats.rights` decide. Who may write starts and restores the
call; another `chat` gets `call/forbidden`, before any `call/exists`. Who
may read joins, knocks and sees it, in `active` and `call/active`; for
others it does not exist, not even its id, and a link token does not help.
Who may read but not write joins to listen: `update` refuses `mic`,
`camera`, `screen` and `windowShare` (`call/forbidden`). Owners and admins
of the chat are admins of its call. `call/active` goes to those in the call
and to the connections that follow the chat. A `members` entry acts at
once: a removed member gets `call/removed` or `call/denied`, and who may no
longer write is muted. A listener runs nothing in the call: a host or
cohost who becomes one loses both, and the call keeps the admins it has, as
when the host leaves. The card is found by its opId, its type and author in
the header, so it works in a closed chat whose body is sealed.

Ordinary participants use full devices of accepted accounts. A guest from
another node can start a [direct call](../features/chat/two-nodes.md#calls)
on the contact's node. `start` gives only `{ state }`. The endpoint starts
with the guest's device id and `:`. `join` confirms that same endpoint.
Only `signal`, `update`, `ping`, `leave` and `end` are also available, for
that call only. No handoff or resume is available. The guest's `leave`
ends the call. Access outside the binding gives `guest/unavailable`.
A local `start` for a foreign pair gives `call/forbidden`.

An account can host three calls. A call has up to eight participants,
six cameras, two screens and 20 lobby places. Nicknames, call titles and
participant titles are clipped to 32, 64 and 48 characters respectively.
A signal's `source` and `target` must match `from` and `to`. Each endpoint
gets 100 signals/s (burst 200) and 10 updates/s (burst 10), then
`call/rate`. Rings last 45 s and handoff offers last 30 s.

## pairing: link a device

The node is only a mailbox. It never sees the secret or the membership in
clear text.

| Method     | Arguments                                                 | Result                               |
| ---------- | --------------------------------------------------------- | ------------------------------------ |
| `create`   | `{ id, method, ttl?, withCode? }`, signed in              | `{ id, method, code, ttl }`          |
| `join`     | `{ id }` or `{ code }`                                    | `{ id, method, ttl }`                |
| `exchange` | `{ id, seq, text }`, nonempty text, `seq` from 1 per side | `{ seq }`                            |
| `confirm`  | `{ id }`, only the inviting device                        | `{ id, ttl }`                        |
| `cancel`   | `{ id }`                                                  | `{ id }`                             |
| `status`   | `{ id }`                                                  | `{ id, role, state, ttl, messages }` |

`method`: `qr`, `link`, `code`, `fingerprint`. `state`: `waiting`, `joined`,
`committed`. `ttl` is in milliseconds, 1 to 30 minutes, 5 by default.
The invitation id is 22 base64url characters. The eight-digit code is
issued for `code`, `fingerprint` and `link` with `withCode: true`, otherwise
`code` is null. Only `link` accepts `withCode: true`.

The node allows 256 sessions, four per inviting account and two per
creating connection. A join needs a free connection. Each
[address](#limits-by-address) may try 30 joins a minute. After eight
misses the connection cannot join again (`pairing/limit`). Each side
numbers messages independently (`pairing/sequence`). A message has at most
16 384 UTF-16 code units (`pairing/size`). Both sides together have 64
messages and 196 608 code units (`pairing/limit`). `status.messages` is
the count.

## chats: the lists of chats

This node keeps one list per scope. Scopes are `chat:<mode>:<id>`, the
comments of a post `chat:<mode>:<id>/<post opId>` and `direct:<low>_<high>`.
When the contacts use different nodes, each node assigns its own positions,
periods and links to the same signed texts. The signed `seen` and `record`
refer to the author's node. See
[chat-entry.js](../../application/static/chat-entry.js) for the format.
The table gives the local calls.

`read` accepts at most one of `before` and `after`. It and `files` default
to 50 entries with a maximum of 128. `find` needs operation ids or
commits. An explicit `ops`, `targets` or `users` list must be nonempty.
Bad arguments give `chats/invalid` and oversized batches `chats/size`.
The local account budget is 2 048 per minute (`chats/rate`). An append
counts by text. Reads, marks and `have` count by call. Personal reads,
file transfers and links also draw on this budget.

| Method      | Arguments                                                | Result                                                                               |
| ----------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `append`    | `{ chat, ops }`, up to 64 texts                          | `{ results: [{ status, seq, code }], head }`                                         |
| `have`      | `{ chat, ops }`, 1 to 64 pairs `[opId, digest]`          | `{ ops: [opId] }` for exact matches by this account                                  |
| `read`      | `{ chat, before?, after?, limit?, known? }`, limit ≤ 128 | `{ entries, head, states, extra, comments }`, at most 1 MiB                          |
| `heads`     | `{ after? }`                                             | `{ items: [{ chat, head, read, peer, role, since, roster, about }], next }`, 64 each |
| `find`      | `{ chat, ops?, commits? }`, up to 64 each                | `{ entries, head }`: entries by opId, `keys` entries by commit                       |
| `state`     | `{ chat, targets }`, up to 64 opIds                      | `{ states, extra, head }`                                                            |
| `keys`      | `{ chat, after?, limit? }`, limit ≤ 256                  | `{ key, members, next }` with the preferred key and member accounts by id            |
| `pins`      | `{ chat, after? }`                                       | `{ states, entries, next, head }`: pinned messages, 64 each                          |
| `authors`   | `{ chat, users }`, up to 64 accounts                     | `{ entries, profiles: [{ userId, seq }], left, head }`: the newest `profile` of each |
| `members`   | `{ chat, after? }`, chats with members                   | `{ items: [{ userId, role, at, since }], next, head }`, 256 each                     |
| `roster`    | `{ chat, before?, after? }`, chats with members          | `{ entries, head, states, extra, comments, next }`: `members` entries, 64 each       |
| `files`     | `{ chat, before?, limit? }`                              | `{ entries, next, head }`: entries with files                                        |
| `mark`      | `{ chat, seq }`                                          | `{ seq, shown }`: own read position, only forward                                    |
| `subscribe` | `{}`                                                     | `true`, then `chats/head`, `chats/mark`, `chats/removed`                             |
| `catalogue` | `{ after?, limit? }`, limit ≤ 64                         | `{ chats: [{ chat, shown, about }], next }`: open chats the node shows               |
| `list`      | `{ chat, shown }`, administrators                        | `true`: shows or hides a founded `chat:open:` chat in the catalogue                  |

- A guest may only append and check texts of its own account in this
  direct chat and advance its own read mark. Guest `append` returns only
  `{ results: [{ status, code }] }`. Guest `mark({ chat, op })` takes the
  operation id of either author's entry. It moves the reader's mark
  forward to the position here and answers `true`, also for an older or
  repeated mark. An unknown id gives `entry/target`. Access is checked
  again after waits, in the queue and before events. Losing access gives
  `guest/unavailable`.
- In both forms of `have`, `digest` is the lowercase hex SHA-256 of the
  exact signed UTF-8 text. Missing or erased texts, another author's
  entries and digest mismatches give no id.
- An entry is the GlobalStorage entry with the content `{ op, shown }`.
  `shown` counts messages, call and recording cards up to it, so
  unread is `head.shown - read.shown`. The fields of `head` are
  `{ chat, seq, hash, period, shown }`.
- `read` gives the newest page without `before` and `after`. `entries`
  also holds the skip paths from `head` down to the page and down to
  `known`, the position the device remembers, so the device stores the
  answer with `head` as trusted. `find`, `pins`, `roster` and `files`
  add the paths of their entries the same way. A path step is a
  GlobalStorage `EntryProofLink` without `salt`, `content` or `erased`.
  A position requested anywhere in the answer appears once as a full
  entry, even on another path. This also applies to `state`, `authors`
  and `personal/read`. The size limit includes the UTF-8 JSON of links,
  entries and accompanying data. In a chat with
  writers `leaders` `comments` holds the
  heads of the comment lists of the page's posts that have comments; the
  cost is that of the page.
- `states` are the node's records of the page's changed messages: edits,
  deletion, restore, pin, end, reactions and votes by account, made by
  `applyEntry` of [`chat-states.js`](../../application/static/chat-states.js),
  the same module devices use. `extra` holds the entries they name outside
  the page, as far as 1 MiB allows; the rest comes with `find`. An erased
  entry is shown as deleted whatever its state says.
- In direct chats states choose reactions, votes and profiles by the
  greatest signed `(seen, opId)` per account. The same rule selects each
  account's pin or unpin. Between accounts devices take the later
  encrypted `at`, the node, which cannot read it, the greater operation
  id. Devices
  compare the encrypted times of all `edits` and `ends`, breaking ties by
  operation id. The single `end` position is a hint.
- `append` takes 1 to 64 texts of at most 256 KiB each in order. Devices
  end a batch at 512 KiB of JSON, with one text at least, so it stays far
  below the limit of a message. A target
  can occur earlier in the batch. Identical texts under one id count
  once, even within a batch. The stored text or the first text stands.
  A different text gives `chats/conflict`. Erased ids stay spent: the
  author the `chat-state` of the id names gets `duplicate`, a change of a
  deleted target `entry/deleted` as a new one gets, any other account
  `chats/conflict`. A result is `stored` or `duplicate` with empty `code`,
  or `refused` with the reason. A batch with more than one distinct
  `members` entry fails with `chats/invalid`.
- A local full device with write access may relay a signed text. In a
  direct chat the author must be one of the two accounts. For a contact
  served elsewhere the node checks the verified foreign account list of
  the active conversation. For local authors it checks the served list.
  New texts require a present full signer and a valid signature. The
  node repeats the id and membership checks in the chat queue.
- Authors can edit their own messages, end their cards and delete their
  entries. Owners and admins can delete other people's messages, cards
  and `profile` entries in open and ordinary chats, feeds and comments.
  Comments use the parent roster. The managing device of a node
  administrator can also delete in open chats and comments on open feeds.
  A feed post still requires a leader of the feed. Only the deleting
  account can restore. Changes must fit the target type. A call card uses its
  operation id as `body.call` (`entry/call`). Its `end` body may include
  `names`, an array of nonempty names of up to 4 096 UTF-16 code units
  in total. Outside direct chats a
  second `end` gives `entry/ended`. Reactions and votes each allow up
  to 1 024 accounts per message (`entry/authors`).
- The node checks each digest in `blobs` and requires exactly `parts`
  distinct proven files including chunks (`entry/blobs`). The proofs
  must belong to the author and this operation, even on a relay.
- A `keys` entry, only in closed and direct chats, holds one envelope for
  each member account at the newest number of its list on the node,
  sorted by account and at most 1 000 (`keys/members`, `keys/shape`).
  While the number of a member changes, no key and no sealed entry is
  taken. In a direct chat several keys can coexist. A sealed entry may
  name any unbroken key for the current pair of numbers (`entry/key`).
  The preferred key has the smallest such `commit` in ASCII order.
  In a closed group only the newest key is fresh until the roster or a
  number changes. A replacement can name another account's failed key
  in `broken` once per hour per reporting account in the chat
  (`keys/fresh`). The method `keys` gives the preferred key as
  `{ commit, seq, author, stale }`, or `null`, and the member accounts as
  `[userId, number, public, head]`, a page at a time by account id;
  `find` with `commits` gives the `keys` entries. Chats with members have
  their own rules below.
- `delete` hides at once and marks the target, its edits, ends, reactions
  and votes for erasure on each node. GlobalStorage erases them in its first
  pass an hour after the 5-minute period of the deletion, once a record of
  periods covers them; `due` in the state is that time and 5 minutes.
  On one node `restore` takes the marks back until a minute before
  erasure (`entry/late`). Between nodes `restore` gives `entry/type`.
  A deletion can precede its target and applies only to a matching
  author's entry, which arrives already erased. The local deletion
  period determines when the sweep can free unreferenced files.
- `pins` pages the pinned messages that are not deleted by the position of
  their pin, oldest first; the cost depends on the number of pins.
- A `profile` entry, body `{ picture }`, gives the picture of its author
  in the list: a file item, or `null` for none. It is not shown, counts in
  no `shown` and gives no notice. It takes the same right as a message in
  that list, so who only comments on a feed writes it into the comments.
  The node keeps one row `chat-author` per list and author, written with
  the author's first entry, with the newest one, without walking the
  list. Deleting that entry, by its author or a moderator, clears it from
  the row. Restoring it brings it back unless a newer one replaced it.
  `authors` gives any reader these entries of the named accounts with
  the paths as in `find`. `profiles` names their positions and `left` the
  accounts that did not fit 1 MiB. The personal list has no profiles
  (`chats/invalid`). The picture follows the usual file rules.
- A device checks the author of an entry with the account list that
  `account/read` gives for the chat.
- Open chats allow every reader. Ordinary and closed groups allow only
  members. A direct chat allows only participants local to this node.
  Losing access stops pages, `chats/head` and `chats/mark`. Guests cannot
  read or subscribe.

### Chats by mode and writers

- `mode` is `open` (the node reads, every account it serves enters),
  `ordinary` (the node reads, by invitation) or `closed` (sealed for the
  members); `writers` is `all` or `leaders`. Both are fixed by the first
  entry, `members` with `prior: 0`, the founder as owner and
  `founding: { mode, writers, founder, salt }`. The id in the scope is the
  first 16 bytes of the SHA-256 of that founding (`chatIdOf` of
  `chat-entry.js`); any other founding, or one in a later entry, gives
  `entry/founding`. The node keeps it with the roster.
- One function, `domain.chats.rights`, gives an account `read`, `write`
  and `lead` in a chat; files, video rooms and presence ask it too. An
  open chat admits every reader under the admission rules, including
  signed-in accounts on public nodes. Other chats require membership.
  Writing requires service. With `all` every served reader of an open
  chat can write, as can members except readers elsewhere. With `leaders`
  only owners and admins can write. Any served reader can comment on a
  feed post. The post must be a `message` in a chat with writers
  `leaders` (`chats/unknown`).
- An account that may not write appends only a `members` entry, as
  leaving; others are `chats/forbidden`, a message of a member who may not
  write `entry/denied`. The types follow `typesOf(shownAs(...))`
  (`entry/type`). The writer check also applies to deletions in a feed.
  An open chat labels a deletion by someone else as the work of
  `a moderator`. The mark, time and erasure follow the usual rules.
- The catalogue lists the open chats that an administrator of the node
  listed with `chats/list`, with how they are shown (`chat` or `feed`)
  and the newest `about`, 64 a page by scope.

### Chats with members

- `chat:ordinary:<id>` is clear and the node serves it to its members
  only. `chat:closed:<id>` is sealed except `keys` and `members`, and its
  keys change with every change of the members. `chat:open:<id>` keeps a
  roster of owners, admins and those who joined, and everyone it serves
  reads it.
- An `append` whose first entry is the founding `members` entry founds the
  chat, and the entries after it follow the new roster. Before it, every
  other call to the chat, `blob/transfer` included, is answered
  `chats/forbidden`, as for a chat of others, so a picture of a new chat
  goes after its first entry.
- `members`: `prior` is the position of the newest `members` entry, so of
  two changes at once only one passes (`entry/prior`). `roster` follows
  `prior` back from the newest `members` entry below `before` (without it
  the newest of all) down to above `after`, 64 entries a page, so a device
  that lags or a newcomer of a closed chat checks the roster; the cost
  grows with the changes of the members, not with the list. Without
  `before`, the page also carries the newest `about` of a leader when it
  is above `after`, so that a follower of an open chat, who has no member
  record, learns its name. Owners and
  admins add and remove members and readers; only owners add, remove or
  change owners and admins; everybody may remove themselves; an owner
  always remains (`entry/role`, `entry/member`, `entry/owner`;
  `membersRule` of `chat-states.js`). Only accounts that the node
  accepted and whose account list it has are added, in every mode
  (`entry/admission`): the node checks each entry of a member against
  that list, and a closed chat takes the member's public key from it. An
  accepted account without a list is an administrator from
  `XXII_NODE_ADMINS` before the first sign-in here, or an account
  accepted after a refusal before its next one. The node keeps one record
  per member, so a change writes only the accounts it names. An open or
  ordinary chat has no limit of members; a closed one takes at most
  1 000 accounts, one envelope each in a `keys` entry (`entry/accounts`).
- `about` holds the name, description and picture, by an owner or admin;
  sealed in a closed chat, so the node never learns the name. Its header
  `target` names the chat's newest `about`, `''` for the first; another
  one gets `entry/prior`, so a change made meanwhile is never overwritten
  unseen. A text the node already holds is answered as stored first.
- A removed member loses reading, live events and files at once and gets
  `chats/removed`. A newcomer reads the whole list of an ordinary chat; in
  a closed chat older keys are not given, so it reads from its joining.
  The node gives files of a closed chat the same way: an entry before the
  account's newest joining gives `protected/missing` in `blob/transfer`,
  in a running grant and as the source of `blob/copy`, on every device of
  the account; the entries themselves still come, for the chain of the
  list.
- Closed chats: a `members` entry, an addition as a removal, makes the
  key stale, so the next sealed entry comes after a new key for the new
  roster (`entry/key`). So a newcomer never gets a key of what was
  written before, and a new key is written only when somebody writes
  next.
- An envelope goes to a member account, not to a device: every full
  device of the account opens it with its account key, a device added
  later too. The `keys` entries are entries of the list like any other.
- Devices: after a `members` entry that adds someone to a closed chat, the
  device that added writes `about` again with its new key. `heads` gives
  `roster` and the position of the newest `about`; when `about.seq` is
  lower, another owner or admin writes it again.
- `heads` lists direct chats and chats the account belongs to by scope.
  Pass `next` as `after` until it is null. Each item includes `role`,
  `since` (the position of the entry that added the account), `roster`
  and the newest `about`.
  An open chat that the account only follows is read with `read`. A
  subscribed connection hears `chats/head` of a chat after it got the chat
  from `heads` or read it, and of a chat it was added to. `members` pages
  the members by account id. Read positions in chats with members go only
  to own devices. Mentions and unread work as in other chats.

## personal: the list of the account

| Method  | Arguments                   | Result                                             |
| ------- | --------------------------- | -------------------------------------------------- |
| `index` | `{ after?, limit? }`        | `{ names: [[name, seq]], head, checkpoint, next }` |
| `read`  | `{ names }`, up to 64 names | `{ entries, head }`, each entry with its path      |

The account's data is the entry list `personal:<userId>` in the format of
`personal-list.js`, written with `chats/append` and read with
`chats/read` by the account's own devices only. Entries are `set`,
`remove` and `checkpoint`; a name is 43 characters of base64url, sealed
on the devices.

- A `set` or `remove` names in `prev` the living entry of its name, 0
  for a new one; a `checkpoint` names the head it was taken at
  (`entry/prior`). An entry is sealed under the account's number
  (`entry/key`) and its `blobs` are staged first, with `parts` the count
  of digests stored under its operation (`entry/blobs`).
- `index` takes a name as `after` and a limit of 1 to 256 (default 256).
  It gives the living entry of each name in the order of names, with
  the newest `checkpoint`. `read` takes 1 to 64
  names (`chats/invalid` for bad input, `chats/size` above 64) and gives
  entries for the living names.
- An entry that a newer one of its name or a `remove` replaced is marked
  after the next checkpoint and erased by GlobalStorage an hour later,
  then its files and file links go; the sweep runs in pages and goes on
  after a crash.

## protected: conversations

| Method          | Arguments                                               | Result                                        |
| --------------- | ------------------------------------------------------- | --------------------------------------------- |
| `invite`        | `{ hash }`                                              | `{ expires }` in Unix milliseconds            |
| `withdraw`      | `{ hash }`                                              | `true`                                        |
| `request`       | `{ text, local?, token?, hash? }`                       | `{ status: 'stored' \| 'duplicate' }`         |
| `introduce`     | `{ text, token? }` on a guest connection before sign-in | `true`                                        |
| `accept`        | `{ text }`                                              | as `request`                                  |
| `admit`         | `{ request, accept }` on one node                       | as `request`                                  |
| `policy`        | `{ text }`                                              | `{ revision }`                                |
| `drop`          | `{ conversation, request? }`                            | `{ status: 'dropped' }` for a pending request |
| `conversations` | `{ after? }`                                            | `{ items, total }` with up to 64 items        |

A served full device registers the base64url SHA-256 of 32 random bytes.
The first valid request spends the invitation. It expires in seven days.
Each account has up to 64 live invitations and 64 pending requests in
each direction. A request on one node can omit the token unless replacing
a removed pair. Between nodes the opener gives its node the invitation
`hash` and the issuer's node the `token`. The issuer's node checks the
[signed nonce](../features/chat/two-nodes.md#invitation) before spending
any invitation. The opener's node checks it when it holds a pair.
Either person may [invite again](../features/chat/two-nodes.md#when-the-right-ends).
Only the issuer's removal invalidates an earlier link for this pair.
`introduce` accepts only requests and acceptances. Removal stays local and
allows the contact to change homes. A block prevents replacement and must
be lifted by its owner before that owner can remove the contact.

The [signed texts](../features/chat/two-nodes.md#invitation) are canonical
and at most 2 KiB each. Between nodes the sender stores its conditional
acceptance as `local` and introduces the request with the token at the
destination. Only the matching signed acceptance introduced in return
activates the pair. Exact retries of the current request succeed. A
cancelled request's late answer fails with `guest/unavailable`. A new
link works even if the two nodes kept different pairs. A later removal
of a signing device leaves the accepted pair valid.

`conversations` takes a zero-based offset `after` (`protected/invalid`)
and orders pairs by the node's increasing `created` value. Each item gives
`{ conversation, request, accept, created, local?, policy?, revision?, previous? }`.
During replacement `previous` gives the old item until acceptance or
`drop`. The old rights remain in force meanwhile. The worker gives
`drop` the request digest so a late cancellation cannot drop a newer one.
The acceptance is `null` while pending. A local full device signs `block`,
`unblock` or `remove` with the request digest and its account's current
revision as `prior`, initially 0. Exact retries return the same revision.
Removal preserves history. Reopening a removed pair requires a valid
invitation. `admit` cannot reopen it. Local devices follow
`protected/conversation`.

## blob: files of entries

| Method     | Arguments                                                    | Result                                               |
| ---------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| `transfer` | `{ mode: 'write', chat, operation, id, reference, op? }`     | `{ token, reference }`, or `{ status: 'duplicate' }` |
| `transfer` | `{ mode: 'read', chat, id, operation }`                      | `{ token, reference }`                               |
| `transfer` | `{ mode: 'release', token }`                                 | `true` or `false`                                    |
| `copy`     | `{ chat, operation, from: { chat, operation }, ids }`, ≤ 512 | `true`                                               |

A write needs `reference: { hash: 'sha256', digest: id, size }` with a
positive size up to 16 MiB + 64 KiB (`protected/size`). `copy` takes 1 to
512 distinct ids, charging one unit per 64 ids or part thereof. Invalid
arguments give `protected/invalid`.

`chat` is the scope of a chat or `personal:<userId>`, `operation` the opId
of the entry that names the file, `id` its SHA-256 digest. The node keeps
the bytes once by their digest, in one namespace for all chats; each use
is a ref `{ account, operation, digest }` in its chat. A file of a closed
chat is its chunks and a sealed manifest, all staged under the opId of the
message; the header `blobs` name only the manifest.

- A write stages a ref before it answers. Once the chat's list holds an
  entry with that operation by that account, the refs of that account and
  operation count as sent, and nothing more is staged under the operation
  (`blob/sent`).
- `op` is the signed text of the entry. With it the node verifies the
  signer, the scope and `operation` and stages the ref under the author.
  A guest of a direct chat writes only with `op` of its own entries; a
  local account may bring `op` of the contact's entry in a direct chat,
  also when another node serves the contact, and of no one else.
  An entry takes the digests in `blobs` and at most `parts` digests in
  all; a write beyond that gives `protected/invalid`. A guest may not
  read or copy, and every refusal it gets is `guest/unavailable` except
  `blob/busy`, `blob/sent`, `chats/disk` and `chats/rate`.
- The right is checked again before each range and at publication: a
  guest session, a chat right or an account that ended stops both.
- A write answers `duplicate` only when this account finished its own
  upload or copy of the digest under this operation. Otherwise it grants
  an upload, also when the node holds the bytes, and the answer does not
  tell: GlobalStorage finishes only from the bytes of this grant
  (`requireUpload`). An account has no storage limit; only the reserve of
  free disk space stops writes (`chats/disk`).
- A new grant of the same device for the same chat, operation, digest
  and size reopens the same draft, even after the node restarts. Other
  grants start their own uploads. The node sweeps drafts after a day of
  inactivity. An expired upload needs a fresh proof even when another
  account still holds the same bytes. After a restart each `prepare`
  checks up to 64 MiB of data missing from the receipt against the
  manifest. The device repeats it for large drafts before sending the
  remaining ranges.
- `copy` adds refs of this account for files that the entry `from` holds
  now in a chat the account reads, so a forwarded file is not uploaded
  again. Each id is checked and its ref written in the queue of its
  digest. Any source that is unknown, foreign or erased, and any id the
  entry does not hold, gives `protected/missing`.
- A ref that no entry holds a day after its last write is freed. The
  bytes go with the last ref of their digest in any chat: the removal and
  every new ref of a digest wait for each other.
- An erased entry frees every ref of its operation, of any account, a
  page at a time. A crash in between leaves the erasure due, and the next
  sweep goes on.
- A read names the chat and the operation of the entry that holds the
  file, or a link (`files/linked`); a bare digest reads nothing. Only a
  ref proven by its own upload or copy reads. A missing one gives
  `protected/missing`.
- The token is used with the `globalstorage` unit below and lives 2
  minutes. `release` gives back a token of files that this connection
  holds and asks no right, so a grant whose right ended frees its place
  too. A transfer counts the memory it can hold, its size up to
  16 MiB for GlobalStorage and up to 2 MiB for the Metacom stream. The
  node holds up to 256 transfers in 256 MiB; one account holds up to 16
  of them in a quarter of that memory (`config/blobs.js`); readers by link
  without an account hold up to 4 by their address and together as many
  as one account. A request that does not fit
  waits up to 4 s, less than the time-out of a call, and leaves when its
  call ends; then it gets `blob/busy`. An account has up to 16 waiting
  requests, and places go round the waiting accounts.

## files: links to files

| Method   | Arguments                     | Result                                                    |
| -------- | ----------------------------- | --------------------------------------------------------- |
| `link`   | `{ digest, operation, hash }` | `{ hash, digest, operation, created }`                    |
| `links`  | `{ after?, limit? }`, ≤ 256   | `{ links: [{ hash, digest, operation, created }], next }` |
| `unlink` | `{ hash }`                    | `true`                                                    |
| `linked` | `{ token, id }`               | `{ token, reference }`, a read grant                      |

A link gives one file of the own personal list. `hash` is the base64url
SHA-256 of a random 32-byte token; the token and the key of the file stay
in the part of the link after `#`.

- `link` needs a living entry `operation` of the own list that names
  `digest` (`files/missing`); an account has up to 512 links
  (`files/limit`). Repeating the same link gives the same reply.
  Reusing its hash for a different link gives `files/invalid`.
- `links` lists the own links by hash. `unlink` removes one, and repeats
  safely. Erasing the entry removes its links.
- `linked` reads the linked digest, or a file the owner staged under the
  same operation, such as a chunk. The link is checked again on every
  range. An unknown, withdrawn or foreign token or id gives
  `files/unknown` alike. A public node answers without sign-in. The rate
  of the account, or of the [address](#limits-by-address) without one, is
  asked before anything is read (`chats/rate`).

## periods: hashes of periods

The node closes a period of 5 minutes when entries came in it and signs one
record of it: the root of a Merkle tree over all its lists, linked to the
record before it and by a skip link to an older one. The records make one
chain numbered by `seq`; a quiet time adds to the next record. The chain
belongs to the storage the node runs, named by `node` and by `replica` of
its signed description. Shapes are in
[`periods-api.d.ts`](../../application/static/periods-api.d.ts), records
and proofs in GlobalStorage `lib/periods.d.ts`.

| Method          | Arguments                | Result                                                       |
| --------------- | ------------------------ | ------------------------------------------------------------ |
| `state`         | `{}`                     | `{ node, held, period, closed }`                             |
| `path`          | `{ from?, to? }`         | `{ records }` with the newest record or one page of the path |
| `prove`         | `{ chat, seq }`          | `{ proof }` of an entry of a chat the account may read       |
| `key`           | `{}`                     | `{ node, versions }`: the key history                        |
| `restarts`      | `{}`                     | `{ restarts }`: the administrator's restarts                 |
| `notice`        | `{ record }`             | true when the record shows that the node went back           |
| `subscribe`     | `{}`                     | `true`, then `periods/closed`                                |
| `clock`         | `{}`                     | `PeriodsClock` with `stopped` and `stoppedEnd`, admins       |
| `confirm`       | `{ time }`               | the clock after it is accepted, admins                       |
| `confirmations` | `{ before? }`            | `{ items: [{ userId, deviceId, at, from, to }], next }`      |
| `endorse`       | `{ version, signature }` | `true`: an administrator signed a key version, admins        |
| `restart`       | `{ restart }`            | `true`: closes go on after the node went back, admins        |
| `check`         | `{}`                     | `{ current, last, damage }`: runs of `verify`, admins        |

- Readers are as for `chats/catalogue`: every signed-in account on a
  public node, the accepted ones on a private node. `prove` needs the right
  to read the chat, as `chats/read`. Each account has `periods.rate` calls
  in `periods.window` (600 per minute by default, `periods/rate`).
  A disabled chain gives `periods/disabled`. Invalid parameters give
  `periods/invalid`. `confirmations` returns up to 64 entries newest
  first. Pass `next` as `before` until it is zero.
- `path` without `from` gives the newest record alone, none before the
  first. With `from` it gives the records from `to`, by default the
  newest, down to `from`, newest first, at most `periods.page` records.
  If the last seq is still above `from`, use it as `to` for the next page.
  The common record links the pages. A record the node has yet to make
  gives `periods/unknown`.
- `prove` covers an entry by the newest record once a record covers its
  period; before that it gives `periods/open`.
- Damaged storage gives `periods/damaged` from `prove`, `path` and `key`;
  that covers a proof that fails the node's own check. The cause goes to
  the log and, once for each place, to `damage` of `check`: the newest
  100, each a problem of the check with `at`.
- `periods/closed` goes once for each pass that closed periods, to each
  connection that called `subscribe` and may still read. A subscribed
  administrator also gets `periods/clock` when the clock jumps and periods
  wait, and `periods/rollback` when the node went back.
- `key` gives every version of the signing key, oldest first, with the
  first record it signs, the `endorsement` of the version before, its
  `proof` and the `admin` signature; empty before the first record. A
  record names its `signerVersion`; a device checks the history with
  `verifyNodeKeys` of GlobalStorage from the version it trusts, passing
  the highest version it has verified as `seen`.
- A reader that kept a record the node did not make passes it to
  `notice`. A record signed by the node's key history that is newer than
  its newest or another under a seq it holds shows that the node went
  back. The node ignores records ending more than one hour ahead of its
  clock. Otherwise closes stop until an administrator signs a `restart`,
  even across restarts of the node. Administrators see `stopped` and
  `stoppedEnd` in `clock`. The latter is the end of the record that stopped
  closes in milliseconds, or zero while they run.
- `restart` takes a restart signed on the administrator's managing device
  with `signRestart` of GlobalStorage, at a record the node holds, with
  `at` no earlier than either record end and at least 1 ms after the last
  restart. The device uses the later of its time and this minimum. The
  node accepts times from this minimum through the later of the minimum
  and its clock plus a minute. Other times give `periods/clock`. An unknown
  record gives `periods/conflict` and an invalid administrator signature
  gives `periods/untrusted`.
- `endorse` takes the signature of a key version made on that device with
  `endorseNodeKey`; a new administrator device signs every version again.
- `confirm` names the time of the administrator's device; more than a
  minute from the node's clock is `periods/clock`.
- The administrator keys are the keys of the present administrator
  devices of the `XXII_NODE_ADMINS` accounts, read from their account
  lists at start and followed as they change. `endorse` and `restart`
  give `periods/admin` while there is none.
- Every `confirm` is kept in the node's list `period-confirmation` before
  the clock is accepted: who, when, the trusted time before and the clock
  accepted.
- `verify` of the whole node starts `periods.every` after the last run
  began and goes in steps of about `periods.lists` lists, `periods.pause`
  apart; a step holds off a close only while it runs. The cursor is kept
  in the record `period-check`, so a restart goes on; a check the storage
  no longer knows starts again. Every problem is logged; `check` shows the
  run going on and the newest finished, with the first 100 problems and
  their count.

## globalstorage file transfers

The node registers five methods with `registerStorage`. Each call needs a
grant for one file on this connection. `blob/transfer` grants reads and
writes. `files/linked` grants reads by link.

| Method        | Arguments                                | Result                       |
| ------------- | ---------------------------------------- | ---------------------------- |
| `manifest`    | `{ token, reference }`                   | Size and chunk hashes        |
| `readRanges`  | `{ token, reference, ranges, streamId }` | Download on the named stream |
| `prepare`     | `{ token, reference, manifest }`         | Missing ranges               |
| `writeRanges` | `{ token, reference, ranges, streamId }` | Upload from the named stream |
| `finish`      | `{ token, reference }`                   | Sealed binary reference      |

Use the granted reference with its size. Range methods complete without
a result body. Each has a 180 s timeout and permits 16 concurrent calls
per account or anonymous address. Each queue runs 256 calls and holds
256 more for up to 15 s. A transfer that waits 30 s for its peer and
receives less than 64 KiB in them ends with 413. After either transfer return the grant with
`blob/transfer` in `release` mode. See the
[GlobalStorage reference](../../docs/libs/reference/globalstorage/README.md)
for the binary and range formats.

## Other units

| Method              | Arguments                                                | Result                                                                  |
| ------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| `ice/servers`       | `{ host }`                                               | `RTCIceServer[]`; TURN only for an announced device of a served account |
| `stream/whip`       | `{ call, endpoint, action: 'offer', url, token?, sdp }`  | `{ status, sdp, location, links }`; 30 per minute                       |
| `stream/whip`       | `{ call, endpoint, action: 'delete', location, token? }` | `{ status }`                                                            |
| `video/announce`    | `{ room, peer, host?, source?, token }`                  | `{ peers, iceServers? }` or `null`                                      |
| `video/announce`    | `{ room, peer, host?, source?, chat, operation }`        | the same                                                                |
| `video/signal`      | `{ room, from, to, message }`                            | `true` or `false`                                                       |
| `video/leave`       | `{ room, peer }`                                         | `true` or `false`                                                       |
| `nodeinfo/describe` | `{ endpoint, nonce? }`, signed in                        | `{ endpoint }` or a signed description                                  |
| `system/introspect` | array of unit names with optional `.version`             | signatures by requested name, unknown units omitted                     |

Without a nonce, `nodeinfo/describe` returns the normalized endpoint
(`nodeinfo/unavailable` for an unusable address). A device sends a fresh
UUID `nonce` with the exact normalized endpoint to get a signed description
(`nodeinfo/invalid` for a bad nonce or a noncanonical address). The endpoint
must match the origin used at sign-in. The node adds `replica`, `nonce`
and `sessionId` to the description and signs it with the identity key of
the Metacom session. The reply includes the PEM
`publicKey`, `signature` and `fingerprint`. The latter is GlobalStorage
`digest('xxii:node:key:1', publicKey)`. The verified `endpoint`, `fingerprint`
and store UUID `replica` form the account's `home`.

A video room is a file: `room` is its digest, and the viewers pass its
chunks to each other. Whoever may read the file now joins: by the token of
a link, or by an entry of an open chat or feed that holds it. The right is
checked at joining and at every announce, which renews the place within
45 s. Only the first reply includes `iceServers`. Their TURN credential names
the device of a served account. For anyone else, a guest, the node derives the
name from the [address](#limits-by-address) of the connection, which the name
does not show. A withdrawn link or an erased entry
ends the place at once with `video/peers` and no peers. When this leaves no
guest from an address in any room, the credentials of that address end too.
Leaving a room by itself ends no credential.
A refused announce gives `null`.
A peer id is a lowercase UUID. Each peer may send 120 signals per 10 s
inside its group. `message` is a Metacom RTC frame within the bounds of
`signal/send`, without `media`. A refused signal gives `false`.

A room has as many groups of 12 places as its viewers need: a newcomer
goes into the fullest group with a free place, else a new group opens, so a
group that shrank fills first. `video/peers` and signals stay inside a
group. `source: true` marks a peer that has the whole video; such a peer may
also take one of 2 more places of a group, so waiting viewers cannot lock it
out. The node holds up to 2 048 groups, about 750 bytes a viewer. An
accepted account holds places in up to 32 rooms, together on all its
connections. A guest holds up to 4 places, one per room, and at most 2
guests from one [address](#limits-by-address) are in all groups of a room.
Every announce counts against the rate of the account, or of the address
without one, before the node reads anything.

`stream/whip` requires a joined endpoint (`stream/forbidden`) and allows
30 calls per minute per account (`stream/rate`). The timeout is 10 s and
the body limit 64 KiB. A refused address or invalid offer gives
`stream/refused`. A failed exchange gives `stream/failed`. An HTTP reply
includes its status. Only a 201 reply of type `application/sdp` supplies
a nonempty answer.

## HTTP

| Path                | Answer                                        |
| ------------------- | --------------------------------------------- |
| `/`                 | The shell page                                |
| `/watch.html`       | The page for shared videos                    |
| `/manifest.json`    | Version and PWA manifest; a good health check |
| `/release-v11.json` | Release id and SHA-256 of each shell file     |
| `/api`              | RPC over HTTP POST and the WebSocket upgrade  |

Inside the browser the worker also answers `/recordings/<id>/<file>`, protected
file and studio asset addresses; these never reach the node.
