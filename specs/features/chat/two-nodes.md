# A direct chat on two nodes

Alice reads her list on A, Bob his on B. Devices bring identical signed
texts to both nodes. The nodes never contact each other. On one node
both read one list. `conversation` is `<low>_<high>`, smaller account id
first. `chat` is `direct:<low>_<high>`.

## Invitation

After sign-in a full device checks the signed
[`nodeinfo/describe`](../../api/server.md#other-units) against its fresh
UUID `nonce`, `sessionId`, origin and Metacom identity key. Its `home` has
three fields.

- `endpoint` is the HTTPS origin of `originOf`, up to 256 characters.
- `fingerprint` is GlobalStorage `digest('xxii:node:key:1', publicKey)`
  of the PEM identity key, 64 hex digits.
- `replica` is the UUID of the store.

1. Bob's full device makes `token`, 32 random bytes in base64url.
   `protected/invite({ hash })` on B keeps only `b64u(sha256(bytes))`
   for Bob and returns `{ expires }`, 7 days ahead in Unix milliseconds.
   Up to 64 invitations per served account are live (`conversation/quota`).
   Bob can withdraw one, and its first request spends it.
2. Link and QR carry Bob's `endpoint`, `/#contact=` and the base64url of
   [canonical](../accounts/protocol.md#encoding)
   `{ v: 3, userId, home, token, expires }`, at most 2 KiB before encoding.
   Alice's worker checks size, fields, ids, matching origin and expiry,
   refusing her own id (`conversation/invalid`). Her node stays A.
   A bare `?contact=` works on one node only.
3. Alice signs a `request` and a conditional `accept` of it. A keeps them
   with `protected/request({ text, local, hash })`. Alice brings her account
   events to B, then `protected/introduce({ text, token })`. B checks
   Bob's service, block, token, request and quota (64 pending each way
   per account). It spends the token atomically with the first request.
4. Bob's device verifies the request against Alice's events before asking
   Bob. On **Accept** it signs `accept`, leaves `protected/accept({ text })`
   on B and brings Bob's events and `protected/introduce({ text })` to A.
   Only this matching answer activates Alice's acceptance on A.
   **Decline** and **Cancel** drop pending requests locally with
   `protected/drop`.
5. When requests cross, both nodes keep the request from the lower
   account id. Only opposite pending requests with the same two verified
   homes qualify. The other person's full device signs the usual answer
   automatically. Sending a request while the matching incoming request
   is already visible also answers it.

Each text is canonical, up to 2 KiB, signed for `conversation` over
`{ v: 3, kind, conversation, userId, deviceId, peer, nonce, home, seq,
head }` and the extra field below, with `sig` added. The signer gives its
own ids and home, a 16-byte nonce and account event id `head` at `seq`.
A `request` adds Bob's `peerHome`. Both acceptances add `request`,
the lowercase hex SHA-256 of the signed request. Alice keeps the ids,
Bob reverses `userId` and `peer`. Their respective homes must match
`home` and `peerHome` of the request. Each signer is full at its head and
still present at acceptance. Later device removal leaves the pair valid
on the nodes. A device counts a text of a removed signer when it holds
that text already, when an own acceptance names the contact's request,
or when the personal `direct-pairs` record of the conversation names the
digests of both the request and the acceptance. The record also names the
digest of the present policy, empty without one. A full device writes it
once it verified these texts while their signers were present. The
record follows the trust of other personal records by its device, also
after recovery. A pair without it waits for the record and gives no
error. The record goes when the contact is removed. A policy of a removed
device that the record does not name, `remove` included, only keeps the
contact blocked until a record names it or a present device signs the
next policy.

For every request from a link, including the first, the nonce is the
first 16 bytes of SHA-256 of UTF-8 `xxii:invite:<hash>`, in base64url.
`hash` is the base64url SHA-256 of the 32 token bytes. Alice's signature
binds her consent to this one invitation. B derives the hash from the
token and checks the nonce before spending the invitation, also when
both people use one node. A checks the nonce against the supplied hash
when it already holds a pair. Requests without a link and all acceptances
use random nonces.

Nodes keep `conversation-evidence`. On sign-in and `protected/conversation`
own devices read `protected/conversations`, 64 pairs per page, including
the latest `policy` and, on A, `local`. Workers verify the texts and keep
them in `conversations` under `local:scope-state:<userId>:direct`.
Introductions retry on reconnect. An exact repeat of the current request
succeeds without spending another invitation. The worker forgets the
token on success or expiry. Only verified homes give addresses. Names and
blocks follow sealed `contacts` and `blocked-contacts`.

## Signing in as a guest

1. On a separate connection Alice's worker requires B's advertised
   fingerprint at the first handshake. A fresh UUID `nonce` added to
   [`auth/challenge`](../../api/server.md#auth-sign-in) with B's `origin`
   selects guest access. The reply adds `node`, the signed description
   with the challenge's `id` as `sessionId`. Before sending anything else
   the worker checks signature, nonce, session, key and home. A mismatch
   closes the connection, warns Alice (`node/key-mismatch`) and keeps
   waiting entries. The chat shows the warning until the key matches
   again and advises checking with the contact before a new invitation.
2. `auth/evidence({ conversation, userId, after, events, token?, request? })`
   brings the sender's signed events after position `after`, initially 0.
   B checks bounds (1 to 16 texts, 8 KiB each, 64 KiB total), then a
   live `token` or the `request` digest of this sender's pending or
   accepted pair. Evidence and introductions are write only and return
   `true`.
3. B checks the new events with `account-list.js` from the state it keeps
   at the end of the list: account, `prev`, signatures, proofs and keys.
   It skips events it holds by their event ids and stores only the new
   ones, assigning local periods, separately from served accounts. A
   shorter list changes nothing. The list grows at the pace of a local
   one: the first 64 positions are free, then each event takes one from a
   stock of 32 that grows by one a day, `remove` and `recover` take none
   and a `recover` passes at most 8 times a day. Another event under a
   held position that the present administrator or recovery key signed
   is a verified fork: it stops access and key distribution
   (`account/fork` locally) until evidence from position 0 comes with an
   invitation made after it. Any other event there is refused and changes
   nothing.
   An invitation holds the list of the last account that brought evidence
   with it, until a request is introduced with it; the list it held before
   leaves unless a pair uses it. Lists without a pair are at most 1 024
   on the node and leave with their invitation or request.
4. The signed response in `auth/authenticate({ response })` includes
   `guest: { conversation, peer, replica, seq, head }` for Bob, B's store
   and Alice's latest head. It omits `events`.
   B checks size (64 KiB) and canonical fields, consumes the connection's
   challenge, checks expiry (30 s), audience, channel binding, role,
   descriptor, signature, exact latest head and present full membership.
   It checks service of `peer`, both signatures, homes, local acceptance
   and absence of block or removal. It returns only `{ sessionId }`.

`admission.check` tests guests first, even for open methods and grants.
Before sign-in it allows only challenge, evidence, introduction and
authentication. After sign-in it allows only these methods in this chat.

| Methods                                          | Restriction             |
| ------------------------------------------------ | ----------------------- |
| `signal/send`                                    | Knock and bound replies |
| `chats/append`, `chats/have`, `chats/mark`       | Guest's own account     |
| `blob/transfer`                                  | `write`, `release` only |
| `globalstorage/prepare`, `writeRanges`, `finish` | Bound upload grant      |
| `call/start`, `join`, `signal`, `update`, `ping` | Own endpoint            |
| `call/leave`, `end`                              | Own endpoint, own call  |

On every call, after waits, inside write queues, on each range and before
events, B rechecks session, scope, service, policy and device membership.
Every access denial gives only `guest/unavailable`, including unknown
accounts, strangers and blocked contacts. Guests get no service, public
reads, presence lists, history or downloads.

Sign-in limits apply. Each [address](../../api/server.md#limits-by-address)
has 64 evidence or introduction calls a minute. Guest connections number
at most 4 per guest account, 32 per destination and 1 024 per node.
Disconnect or 30 minutes idle ends access. After authorization each guest
account has 256 mesh signals per 10 s (`signal/rate`) and 3 rings per
minute (`call/rate`). Separate limits per minute allow 128 appended texts,
128 `have` calls and 128 read marks (`chats/rate`). Each destination has
eight times these rates.

## When the right ends

`protected/policy({ text })` takes the local full device's signed
`{ v: 3, kind, conversation, userId, deviceId, request, prior, sig }`
as above. For `block`, `unblock` or `remove` the node checks session
signer, request digest and current revision `prior`, initially 0. It keeps
the text with the pair and returns `{ revision: prior + 1 }`. Exact retries
succeed, stale changes get `entry/prior`. Removal stays on the account's
own node. Its devices send no policy to the other node. A guest gets the
same refusal for removal and blocking. `protected/admit` cannot reopen
a removed pair.

Either person may invite again on one or two nodes. The opener sends a
signed request. The issuer accepts in the same sidebar row, even if that
person still has the contact. Crossed requests follow the rule above.
The conversation id, lists, keys and signed entries stay the same.

| Action                          | Result                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------- |
| Remove while blocking           | Refused. Only the account that blocked can unblock first.                             |
| Open a link while either blocks | No replacement. Guest refusals give `guest/unavailable`.                              |
| The issuer removed the contact  | Only a link made after the issuer's removal works for this pair.                      |
| The opener removed the contact  | Opening an earlier valid link and signing a request gives fresh consent.              |
| Both removed the contact        | Only the issuer's removal sets the cutoff, even on one node.                          |
| The contact changed homes       | A local removal allows the new home. A pair still in force requires the same homes.   |
| Wait for an answer              | Each node keeps its former pair and its rights until it gets the matching acceptance. |
| Decline or cancel               | The local pending request goes. The previous pair remains as it was.                  |
| Cancel after the issuer accepts | The issuer sees an unconfirmed acceptance. Either person can invite again.            |

The issuing node checks that the link is unspent and unexpired. It compares
its creation time with the issuer's `remove` for this pair, using its own
increasing clock for both. Removal leaves links for other people usable.

If Alice cancels after Bob accepts on B, A refuses the late answer.
Alice sees her previous chat or no contact if this was her first request.
Bob keeps the new pair on B. His chat shows that A has yet to confirm
his acceptance and suggests exchanging a fresh link. Either person can
make that link even if the nodes hold different pairs or one has no pair.
An old request cannot spend the new invitation. Dropping a request leaves
its invitation spent. A stranger can only request a separate chat.

Own devices compare the node's `created` values when the request changes,
verify both signatures again and replace the `direct-pairs` digests on
acceptance. Policy revisions start at zero for the new request. A late
policy for the old digest cannot change it.

Blocking or removing stops outgoing entries, keys and retries locally at
once and ends incoming access when the node receives the change. Offline
changes wait. Unblocking resumes waiting items. After each account event,
including `remove` and `recover`, remaining full devices immediately send
`auth/evidence` to every contact's node without signing in. They advance
`after` per home only on success and retry on reconnect. Local devices
follow `account/head` and `account/read`. Each party closes affected
sessions, routes, links, grants and calls on learning of a block,
removal or withdrawal of service.

## Both lists

For open or recent chats Alice sends the mesh `knock` with
`signal/send({ scope, to: peer, data })`. B selects up to two announced
full devices. Each answers with an offer or a knock so the higher device
id offers. B binds the route to both connections, scope, device ids and
RTC `generation`. No answer gives `signal/offline`. The
[mesh limits and device checks](../../api/peer.md) apply.

Alice's outbox sends `direct` with any waiting `keys` immediately.
Without waiting for a link or receipt it appends to A and, as guest,
to B. Bob checks scope, block, sending device, full membership,
signatures and key match. He keeps the texts, answers `ack` with their
`ops` and appends them unchanged to B.
Only a contact's receipt gives **delivered directly**. It survives
restart and confirms neither list. Alice retries each write separately.

`chats/append({ chat, ops })` takes 1 to 64 texts, each up to 256 KiB.

1. The node checks access, limits (`chats/invalid`, `chats/size`), canonical
   form, scope and author. On devices and nodes, even within a batch, equal
   texts under one `opId` count once (`duplicate`). The first stands.
   A different text gets `chats/conflict` and no receipt. Erased ids
   stay spent: `duplicate` for the author the node's state names,
   `chats/conflict` for any other account.
2. For new texts it checks present full membership in the local or
   foreign list (`entry/denied`), signature (`entry/signature`), files,
   key and target. It repeats access, membership and duplicate checks
   in the chat queue. Guests get only `{ results: [{ status, code }] }`
   in order, `stored`, `duplicate` or `refused`, with `code: ''` on success.

Each node assigns its own `seq`, `period`, links, hashes and proofs.
Signed `seen` and `record` refer exclusively to the author's node.

### After an interruption

Any full device of Alice checks all her verified entries on A.
It keeps `{ checked, through, before }` per account, chat and pair of
replicas, initially zero. Reconnection or `chats/head` resumes an
unfinished pass. Whenever idle with A's head above `checked`, it sets
`through` to that head position and `before` to `through + 1`.

- It scans up to 64 consecutive positions, fewer when their texts are
  large, below `before` down to
  `checked + 1`, waiting at gaps. For Alice's unerased entries it asks B
  `chats/have({ chat, ops })` with 1 to 64 pairs `[opId, digest]`, using
  lowercase hex SHA-256 of the signed UTF-8 text. Only exact matches by
  this account in this chat return in `{ ops: [opId] }`.
- It sends missing texts, starting with keys and targets, in batches of at
  most 64 texts and 512 KiB of JSON, with one text at least. It saves the
  lowest scanned position as `before` only after confirmation or saving
  outstanding ids locally. It repeats a step on a lost reply and scans
  to the bottom even after a full match. Then `checked` becomes `through`.
  Neither node keeps work for the other.
- The outbox retries outstanding ids independently on reconnect, after
  backoff for `chats/rate`, `chats/disk` or `blob/busy`, or when a key or
  target arrives. A conflict, removed signer or obsolete key leaves a
  visible failed copy. Only the same signed text confirms an own item.
  Another text under its id, from the node or in the copy, makes it a
  failed copy under a new id with its files, which **Retry** sends as a
  new message; a text replayed after a rollback is opened for this. An
  own change of a deleted target (`entry/deleted`) ends without a trace.
  While just one node has a message or file, its
  note says which server has it and which is still waiting. Once offered,
  a text never changes under its id.

## What people see

These rules apply to all direct chats, including those on one node.

- Messages and cards, waiting ones too, sort across pages by signed
  `timestamp`, then `opId` in ascending ASCII order. For order, dates
  and the sidebar a time counts no later than 5 minutes after the period
  in which the node stored the entry, a waiting one no later than 5
  minutes after the device's clock. Earlier times stay as signed: a
  late message or one from a slow clock can appear higher up.
  Confirmation keeps its place unless the bound moves it. The node's `states` only help find signed changes.
- Devices hold changes by `target` until the right entry arrives. A
  reply shows the [earlier message notice](messages.md#loading) until
  `replyTo` arrives. Only the author edits a message, ends a card or
  deletes a message, card or profile. The greatest `(edited, opId)` wins
  among edits, the greatest `(at, opId)` among ends.
- Per message and account the greatest `(seen, opId)` wins separately
  for `react` and `vote`, replacing the whole set even when empty. The
  same order selects each account's `profile` and last pin or unpin.
  Between accounts the later signed `at` of a pin or unpin wins, bounded
  as the order of messages, then the greater id. Two quick clicks with
  equal `seen` can leave the first showing.
- Only `restore` can change a deleted entry (`entry/deleted`). A missing
  target gives `entry/target` for retry, except that between nodes a
  `delete` waits in the list and applies only to a matching author's
  target. Deletion wins over edits, leaving a placeholder only for live
  replies. **Undo** lasts 5 s. Neither path sends before 7 s. Between
  nodes a sent deletion has no Undo (`restore` gives `entry/type`). On one
  node the [restore deadline](../../api/server.md#chats-the-lists-of-chats)
  stays (`entry/late`). Each node erases by its own deletion period.
- Several `keys` entries with
  [matching envelopes](../accounts/protocol.md#keys-of-a-scope) pass
  for the same two account key numbers (`keys/shape`, `keys/members`).
  Nodes accept every current unbroken key until rotation (`entry/key`).
  `chats/keys` returns the smallest such `commit` in ASCII order. Devices
  seal with it, making one if needed. `broken` names another account's
  failed commit at most once an hour per account (`keys/fresh`).
  Both simultaneous first messages open. Each entry opens by its named
  `key`, fetched by `chats/find` with `commits` if missing.
- Read marks and unread counts work as in every chat, by the positions of
  the own node. Between nodes a device that showed the chat also tells the
  contact's node, as guest, `chats/mark({ chat, op })` with the operation
  of the newest shown entry. That node moves the reader's mark to the
  position `op` has in its own list, never back, and answers `true`. An
  unknown `op` gives `entry/target`, and the device tries again after the
  next delivery. Only the newest mark waits for a reconnect. It is a state
  of the node, not an entry. Background loading and a chat covered by
  another screen leave the read mark alone.

## The whole history on a device

After sign-in the Service Worker subscribes and walks `chats/heads`, 64
per page. Every full device fills each `entryCopy('chat-entry', chat, replica)`
down to position 1, even for unopened direct chats. New and recovered
devices open older account keys through `prior`. A storage device keeps
the same sealed entries without opening or authoring them. File bytes
follow the file settings.

Each copy has its own cursor as above. One step reads up to 50
positions newest first by `chats/read({ chat, before, limit, known })`
with the copy's head position as `known` and a 1 MiB page budget.
`entryCopy.store` checks hashes, neighbours and paths to page and known
head. The worker checks signatures and full membership at the local
period. Only consecutive verified positions advance the cursor. It retries
late or unlinked pages once (`ECONFLICT`, `EUNTRUSTED`). A rewrite
(`EREWRITTEN`) stops loading with a warning and keeps the copy.
[Signed history](signed-history.md) proves either author's entry here.
Only a local author's `record` is compared with this node's chain.

One page runs at a time, taking chats in turn. Loading yields to anything
the person waits for. The worker rechecks account, lock and connection
before writing and resumes on unlock or reconnect. Equal completed heads
need no page or timer. On `QuotaExceededError` loading pauses, keeps
history, outbox and cursor, reports low space and offers **Retry**.

## Files

Alice stages the [sealed bytes](../accounts/protocol.md#files) on A.
Whoever has them first stages them on B. Bob does it after `peerfiles`
and `peertransfer`, otherwise Alice does it as guest. Both add the signed
text as `op` to the
[`blob/transfer` write](../../api/server.md#blob-files-of-entries).
B verifies signer, scope and `operation`, staging under the author's id.
The grant binds connection, chat, operation, digest and size for 2 minutes.
Limits are 16 simultaneous transfers per account, 256 per node.
Each path proves bytes, chunks first, details and manifest last. Append
requires all `blobs` and exactly `parts` distinct proven digests
(`entry/blobs`). On `blob/sent` the device checks the entry again.
Alice can retry from A. Unfinished references expire after a day.
Erasure frees unused files independently. A digest alone gives no read.

## Calls

Alice calls Bob on B. `call/start` binds her guest connection to this
chat, call and `<deviceId>:<suffix>`. It returns only `{ state }`.
`join` only confirms that endpoint. She receives only its `state`,
`ringing`, `signal` and `ended` events and signals only Bob's joined endpoint.
B rings Bob's signed-in full devices. First answer, decline or 45 s
stops all rings. One endpoint per account joins. The
[call limits](../calls/session.md#limits) apply, including 30 s before
removing a silent endpoint. Alice keeps this call apart from local
`call/active` reloads and writes sealed `call` and `end` entries to both
lists even for a missed call. Rings and SDP never queue.

When both call each other at once, each rings on the other's node. Devices
that see both calls of one chat keep the one with the smaller call id in
ASCII order, join it and end the other without a missed call.

Both get [ICE and TURN](../calls/network.md) from their own `ice/servers`.
**Force relay** without TURN opens no link. Media goes over WebRTC.
Between nodes there is no participant relay, call link, lobby, handoff,
group, feed, pairing or account move.

## What is visible

Both nodes see connection addresses, accounts, devices, homes, times,
sizes, operation types, targets and file digests. B sees call signaling.
Both see how far the other person has read. Neither gets message bodies
or file keys. Without forced relay
the browsers can see each other's IP address.

A stolen full device keeps old keys and copies. Until B hears of removal
it can present the older list, ring, signal, upload and write as Alice.
It can receive from devices still trusting it. The delay has no time
bound. Removal cannot take copies back.
