# Data model

Source of truth: `application/static/storage-schema.js`, used by both the
browser and the node.

## Identity of a record

Application objects have [globally unique IDs](../../specs/adr/003-records.md).
The node checks the caller's rights for the scope of each chat request.

The storage key `compoundId(entity, scope, externalId)` is the canonical
JSON array text of the three parts, at most 1 024 bytes. All replicas
derive the same key for the same record. The two preference entities and
`author`, `chat`, `feed` and `profile-photo` index `externalId`.

## Scopes

| Scope                     | Meaning                                                                            | Who writes                                 | Kept by                                  |
| ------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------- |
| `chat:<mode>:<id>`        | A chat; `<mode>` is `open`, `ordinary` or `closed`, `<id>` comes from its founding | writers of the chat, `domain.chats.rights` | the node; copies on devices that read it |
| `chat:<mode>:<id>/<opId>` | Comments of a message of an open or ordinary chat                                  | readers of the chat                        | the same                                 |
| `account:<userId>`        | Account event ledger                                                               | managing device or recovery signer         | home node                                |
| `direct:<low>_<high>`     | Two accounts, ids sorted                                                           | full devices of both accounts              | each account's node and devices          |
| `personal:<userId>`       | One account, all its devices                                                       | own full devices                           | own devices; node as sealed records      |
| `local:<name>`            | Data local to the node or device                                                   | the storage owner                          | that node or device                      |

## Entities

| Group                 | Entities                                                                                                                                                                                                                  | Kind      | Sync                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------- |
| Account lists         | `account-record`, `account-marker`, `account-founding` on nodes, `account-event` and `account-state` on devices                                                                                                           | mutable   | `local`                    |
| Snapshot entities     | `author`, `chat`, `feed`, `profile-photo`                                                                                                                                                                                 | mutable   | `snapshot`                 |
| Conversations         | `conversation-evidence`                                                                                                                                                                                                   | versioned | `local`                    |
| Keys and journals     | `scope-state`, `pairing-journal`, `enrollment-merge`, `local-private-preference`                                                                                                                                          | mutable   | `local`, encrypted at rest |
| Settings              | `local-preference`, `app-settings`, `call-settings`, `contact-volume`, `profile`, `device-labels`, `subscriptions`                                                                                                        | mutable   | `local`                    |
| Personal collections  | `contacts`, `saved-messages`, `followed-threads`, `blocked-contacts`, `accepted-groups`, `direct-pairs`, `hidden`, `sidebar-pins`, `video-playlists`, `playlist-items`, `video-history`, `drafts`, `recordings`, `shared` | mutable   | `local`                    |
| Local media           | `local-recording`, `local-recording-poster`, `local-file`, `local-studio-asset`, `local-studio-settings`                                                                                                                  | mutable   | `local`                    |
| Files on the device   | `file-state`, `file-cache`, `file-hold` (encrypted at rest), `file-use`, `file-unlink`, `recording-publication`                                                                                                           | mutable   | `local`                    |
| Node and installation | `selected-uplink`, `admission`, `installation`, `storage-maintenance`, `admin-transfers`, `leave-requests`, `period-check`, `turn-revocation`                                                                             | mutable   | `local`                    |
| Signed history        | `period-node`, `period-finding`                                                                                                                                                                                           | mutable   | `local`                    |
| Lists of chats        | `chat-entry` (lists on the node, their copies on devices), `chat-files`, `period-confirmation` (the node's confirmations of its clock), `account-entry` (account lists, a ledger)                                         | log       | `local`                    |
| Chats on the node     | `chat-state`, `chat-meta`, `chat-read`, `chat-key`, `chat-member`, `chat-group`, `chat-author`, `chat-commit`, `chat-listed`, `blob-ref`, `file-link`, `erase-due`, `personal-name`, `personal-dead`, `personal-sweep`    | mutable   | `local`                    |
| Chats on devices      | `chat-head`, `chat-order`, `chat-change`, `chat-history`, `chat-author`, `chat-state`, `erase-due`, `chat-member`, `chat-group`, `key-position`, `list-key` and `chat-outbox` (encrypted at rest), `personal-record`      | mutable   | `local`                    |

`local` means GlobalStorage does not synchronize the record itself.

The home node keeps each served account's signed events in `account-entry`.
The ledger retains every entry. `account-record` holds the state at its
head. `account-founding` holds the events of a pending service request.
See [first start](../operations/README.md#first-start).

For [direct conversations](../../specs/features/chat/two-nodes.md) the node
keeps four local scopes.

- `local:node-invitations` holds `account-founding` records keyed by the
  SHA-256 hash of the random invitation bytes. Each holds the issuing
  account id, its time of making and expiry, and the foreign account
  whose list it holds. The invitation record contains only the hash of the token.
- `local:node-conversations` holds `conversation-evidence` keyed by the
  conversation digest. It keeps the signed request, conditional and final
  acceptances, foreign account id and the latest signed policy and revision
  of each local party. The first request records the spent invitation hash
  in the same write. During replacement `previous` retains the accepted
  or removed pair. Each local `remove` policy has its own `created` value
  on the same increasing clock as invitations and requests. The node
  compares a link only with its issuer's removal for this pair. Only
  local participants get a `chat-member` index.
- `local:foreign-accounts` holds `account-record` by foreign account id:
  the state at the end of the verified list, its pace, length, last event
  and a fork flag with its time. `local:foreign-events` holds the events
  with their local periods in pages of 16, `account-record` keyed
  `<userId>:<page>`; a call writes only the pages its new events go to.
  The node loads the records without a replay and discards a list when
  no conversation uses it and no live invitation holds it. These records
  grant neither node service nor reading rights.

On the node `admission` keeps one record per account in `local:admission`:
`state` (`requested`, `accepted`, `refused`, `withdrawn`), `by` and `at` of
the last change, the person's `note`, the `reason` for the person and the
`history` of changes.

The worker saves `served` with `conversations` in the account's direct
scope. A withdrawal keeps delivery paused across an offline restart.

In `local:catalogue`, each `chat-listed` record names one open chat an
administrator chose to show. `chats/catalogue` reads the current details
from the chat. `domain.chats.rights` decides who may read or write it.
The personal collection `subscriptions` records which open chats and
feeds the person follows.

Personal collections reach the person's other devices through the entry
list `personal:<userId>` (`personal-list.js`): each record is a `set`
entry of its whole state under a name that only own devices can read, or
a `remove`; the node marks superseded values for erasure after the personal
list's signed `checkpoint` entry. This entry covers the live index.
Each device keeps each live record and its pending change in
`personal-record`. It stores the opened values in the collections above
(`personal-sync.js`).

`accepted-groups` records acceptance by group scope (`chat:ordinary:<id>`
or `chat:closed:<id>`). The `since` field gives the starting position.
Only **Accept** records an invitation as accepted, including one from a
contact. Each device checks that the record matches the current membership.

`direct-pairs` keeps one record per direct conversation with the hex
SHA-256 digests of its `request`, `accept` and present `policy` (`''`
without one). A full device writes it once it verified them while their
signers were present, and removes it with the contact. Other own devices
then accept these texts after their signer is removed. A policy the record
does not name keeps the contact blocked (`direct-service.js`).

A device keeps the [signed history](../../specs/features/chat/signed-history.md)
of each node in `local:periods`: `period-node` by a hash of the node's
address holds the address, `name`, the storage the node runs, the number of
its current `chain`, the trusted key `{ version, publicKey }`, `trustedAt`
of the last decision to trust it again, the newest record it accepted, the
time of the last comparison and when each opened chat was last checked (at
most 256); `period-finding` holds what contradicted them, at most 64 for
each node, with `settled`, the time the person trusted the node again after
it. The copies of the lists of a node are kept under its `name`: those of
another storage under the same address are apart.

Kinds:

- **mutable**: fields merge by last writer, with CRDT counters and sets.
- **versioned**: a graph of revisions; concurrent edits become two heads.
- **immutable**: written once.
- **log**: a list of entries with positions, hash links and skip links;
  the operation index maps ids to positions. A ledger requires the expected
  head on every append and keeps all its entries.

Search checks message text on the device. The order index locates
direct entries by time and id. It is separate from text matching.

## Lists of chats

Every change of a chat is one entry of the chat's list on the node:
messages, edits, deletion marks, reactions, votes, pins, call and
recording cards and their end, keys and members. The node gives the
position. Devices load the newest entries first and verify the links
to the head they already have
([server API](../../specs/api/server.md#chats-the-lists-of-chats)). The
content of an entry is `{ op, shown }`: the operation text and the number
of shown entries up to it.

In a [direct chat on two nodes](../../specs/features/chat/two-nodes.md)
each node keeps a separate list under the same scope. The signed text
and operation id travel together. Each list assigns its own positions,
periods, links and proofs. The signed `seen` and `record` refer to the
author's node. A read mark in `chat-read` always uses a local position.
Neither node keeps an outbox for the other.

Every device fills its direct copies down to position 1, even for chats
the person has never opened. The worker reads up to 50 positions at a
time and advances only over verified consecutive positions. A storage
device keeps the same ciphertext. A full device can open earlier account
keys through `prior`. File bytes follow the person's download settings.

Each node signs one record for each five-minute UTC period with entries.
The root covers all list heads. The records form one chain per node.
A device checks a proof from either author against the local node's record.
It compares the author's signed `record` only for a local author.

An operation (`chat-entry.js`, version 3) has a clear header `{ v, scope,
userId, deviceId, opId, type, target, seen, blobs, parts, key, salt,
record }` and either a clear `body` or the sealed `ct`. The device signs
the header with the SHA-256 of the body or of `ct`. `parts` is the number
of distinct digests stored under the operation: 0 exactly when `blobs` is
empty, otherwise at least `blobs.length`. A sealed entry names the
`commit` of its chat key in `key` and has a random `salt`; a clear one has
both empty. `record` is `{ seq, hash }` of the newest record of the node's
signed history that the device kept, or `null`. The account list of the
author for the period the node gave the entry verifies its device.

| Mode       | Scopes                         | Body                                                 |
| ---------- | ------------------------------ | ---------------------------------------------------- |
| `open`     | `chat:open:<id>`               | clear                                                |
| `ordinary` | `chat:ordinary:<id>`           | clear; the node serves it to members only            |
| `closed`   | `direct:*`, `chat:closed:<id>` | sealed with the chat key; `keys` and `members` clear |

- The mode is part of the scope, so it is in every signature and in the
  list's start hash: it cannot change after creation.
- `opId` names a message or card everywhere; `target` is the opId a
  change concerns; `blobs` are the digests the entry keeps alive. A file
  is named by its manifest, which lists the chunks; in a closed chat the
  file item carries the file's own random key and the manifest is sealed
  with it.
- A closed group has one key at a time for all its member accounts.
  A `keys` entry `{ commit, envelopes, broken }` carries one envelope for
  each member account, sealed to its account key of a given number, at
  most 1 000 in one entry. A key made before a `members` entry or before a
  new account key of a member is not used for new entries; `broken` names
  a key whose envelope did not open
  ([account protocol](../../specs/features/accounts/protocol.md#keys-of-a-scope)).
- For a direct chat, `chat-commit` indexes every key by commit, with
  its position, author, both account key numbers and any report that
  it failed. `chat-key` names the smallest unbroken commit for the pair
  of numbers and keeps the last report time per account. A new number
  makes all keys for the previous pair stale.
- For direct chats, `chat-state` keeps each account's greatest signed
  `(seen, opId)` for reactions, votes and pins. Between accounts devices
  take the later signed `at` of a pin or unpin, bounded by the period,
  then the greater id; the node keeps the id. `chat-author` uses the
  same signed order for each profile. States name every edit and end so
  a device can compare the encrypted times.
- A message state keeps only the current reaction and vote per account.
  On the node and in non-direct copies, `chat-change` indexes the exact
  positions of superseded reactions and votes by target and block of 256
  list positions. A late entry joins its block once. The node writes the
  blocks before marking or restoring entries and keeps them through the
  restore window. Both operations include only positions below the
  deletion. The node drops the blocks once the target is erased. A device
  drops positions after erasing its copy and schedules another pass when
  an older change arrives late.
- Members of a group: `members` entries add accounts with a role (`owner`,
  `admin`, `member`, `reader`) and remove them, at most 256 each per entry;
  `prior` names the previous `members` entry. The first one, with `prior`
  0, carries `founding { mode, writers, founder, salt }`, whose hash gives
  the id of the chat. An ordinary group has no limit of members, a closed
  one takes at most 1 000 accounts.
- Deletion: a `delete` mark hides the target at once and marks it, its
  edits, reactions and votes for erasure in the list. GlobalStorage erases
  them once the node has a signed record covering the entry and an hour
  has elapsed from the start of the step that marked it. On one node a
  `restore` is possible until [one minute before erasure](../../specs/api/server.md#chats-the-lists-of-chats).
  The position, links and mark stay. The node then frees the files no other entry
  names. An erased entry counts as deleted whatever its state says.
- Between nodes there is no restore. A deletion before its target waits
  in `chat-state` by target and author. GlobalStorage can mark only an
  earlier position for erasure. If the matching target comes later, the
  node verifies it and records a spent position with a salted digest,
  the deletion position, type, `seen` and `shown`. It discards the salt
  and text and serves the position as erased. File cleanup uses the
  period of the deletion on this node in either order.
- Each direct copy has a `chat-history` cursor per account and replica.
  `checked` is the completed prefix, `through` the head of the current pass
  and `before` the exclusive upper bound of the next page. `chat-order`
  sorts by signed time, then ascending ASCII operation id. The time is
  capped at five minutes after the local period start, or five minutes
  after the device clock for a pending item. Local positions still
  determine read marks, mentions and replies.
  Incoming replies that lack a parent are indexed by its operation id.
  The worker resolves up to 64 at a time when it learns the parent.
  `chat-author` points to the selected profile in the copy.
- On a device `chat-state` holds what `chat-states.js` derives from verified
  changes. Node states help locate entries. Direct edits and ends keep
  the winning signed time and id, even before the target arrives.
  The `chat-change` index lets the worker erase older direct changes
  in batches without keeping them in the target's state.
  A deleted target gets an `erase-due` record; after its time the device
  erases the target and its changes in its copy too.
- Groups on a device: `chat-member` and `chat-group` hold the roster the
  device derived from verified `members` entries, not the node's records.

Linked devices exchange their own signed entries and direct receipts
([peer API](../../specs/api/peer.md#frames-of-sync)). An
item of `chat-outbox` keeps `shared`, set when its text is sealed; it
orders the offers. An offered two-node entry keeps its signed text.
A conflict leaves a failed copy for retry under a fresh id. An item with files keeps `filed`,
the files as the device sealed them with the key of the entry, and
`staged`, set when they are on the node; the entry is sealed after
`filed` and sent after `staged`. A waiting item keeps `waits`, what it
waits for that the person can be told: `chats/disk` (no room on the
node), `sync/offline`, `keys/none` or `chat/blocked`; the chat is told only when it
changes, and it is cleared when the item goes on.

Direct receipts live in encrypted `chat-outbox` records by opId under
`local:delivered:<userId>:<chat>`. They survive removal of the pending
item on confirmation. A contact's read mark supersedes receipts up to
that position in the local copy. The worker evicts those records and
ignores late acknowledgements for the same entries. A waiting receipt
stays until the entry gets a position. Forgetting the chat removes all
remaining receipts.

`chat-delivery.js` uses the same encrypted entity for the contact's
copy, under `local:guest:<side>:<chat>:<own replica>:<contact replica>`.
The side is 0 for the first account in the chat id and 1 for the second.
`pass` holds `{ checked, through, before }`, `mark` holds the newest
waiting `{ seq, op }` and a final refusal keeps its code by operation id.
The scope with `:waiting` appended holds outstanding ids. A retry reads
up to 64 ids and gets their signed texts from the pending items or the
verified local copy.

When restoring a direct list across nodes, `replay:<chat>` in the outbox
holds the first operation id and a pause flag. Records in the outbox
scope with `:replay:<chat>` appended link each item to the next one.
Recovery reads backwards and replays the oldest entries first, up to
64 at a time.

An entry from a link has `received` and the device that signed it, at
most 64 per device in one chat and 256 or 4 MiB per device in all. It is
shown until the local copy holds the entry. A contact's entry from
another node has `bring` and waits for local append, including after
restart. Other offers expire after seven days, when their author
withdraws them or when the device loses access. Only
entries outside direct chats go when a later offer omits them. The worker
loads the pending outbox on startup. Its size grows with this device's
waiting writes and the devices that offered entries in the past 7 days.

## Encryption at rest

| Key name               | Protects                                                                 |
| ---------------------- | ------------------------------------------------------------------------ |
| `xxii-protected-state` | `scope-state`, `pairing-journal`, `list-key`, `chat-outbox`, `file-hold` |
| `xxii-preferences`     | `local-private-preference`                                               |
| `xxii-enrollment`      | `enrollment-merge`                                                       |

With a password set, these keys open only after it is entered. Opened
records of the personal list (contacts, saved messages, settings, drafts
and the others, with their `personal-record` rows) and recordings are
stored in clear text on the device. Chat lists keep entries
as sent. Closed chats seal the content, open and ordinary chats carry it
in clear text.

## Kinds of a device

The account list gives each device a kind; a device has no other rights
of its own. What it reads and writes in a chat follows from the rights of
its account there (`domain.chats.rights`).

| Kind      | Does                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `full`    | Opens the account keys and the chat keys, signs entries, takes calls      |
| `storage` | Keeps encrypted copies and reads them from the node; opens and signs none |

A full device normally writes for a served account. In an accepted
two-node conversation a guest can submit its own account's signed entries
and a local full device can submit the contact's original text. A guest
cannot read history on the contact's node. A withdrawn account retains
read access to its own data for 30 days.
See [node access](../operations/configuration.md#access-to-the-node).

## Files and binaries

- A binary is named by hash, algorithm and size, inside a namespace. Equal
  bytes in one namespace are stored once.
- The node keeps one copy per digest in the `files` namespace. Each use
  has its own `blob-ref` for the chat, account and operation. A grant
  permits reading or writing one file.
- A ref is `proven` once its account's own upload or copy finished. Only
  a proven ref reads, keeps its bytes at append and stays after the
  entry: a staged ref never opens bytes that came for another entry.
- A file of a direct chat is staged on both nodes under its author. On
  the contact's node the signed entry names the author and bounds the
  ref count by its `parts`. Each node frees its refs on its own.
- Large files travel in chunks. Each chunk is named by the digest of the
  stored bytes. A sealed file has its own key, so the node does not learn
  its plaintext digest.
- A recording starts as a local file. Personal sync seals and uploads it
  before sending its entry. Later entries can reuse the stored bytes.

## Physical layout

| Place                               | Content                                                               |
| ----------------------------------- | --------------------------------------------------------------------- |
| Browser OPFS, root of GlobalStorage | records, revisions, list copies, binaries, keys, journal, metadata    |
| Browser IndexedDB                   | storage lease and rebuildable indexes                                 |
| Browser Cache Storage               | release caches (`xxii.release.v11-<id>`) and `xxii.release.v11.meta`  |
| Browser `localStorage`              | not used; the worker puts the theme into the page it serves           |
| Node `<XXII_DATA>/globalstorage`    | records, ledgers, lists, keys, signed periods, disk indexes and files |
| Node memory                         | presence, calls, pairings, video rooms, rate limits                   |

## Retention

| Data                          | Rule                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| Mutable and immutable records | current state only                                                                                     |
| Versioned records             | full history                                                                                           |
| Lists of chats                | no age or count limit. Erasure keeps the position, digest and links                                    |
| Copies of lists on devices    | complete direct history, loaded pages for other chats                                                  |
| Synchronization journal       | bounded by entries, age and bytes ([docs/operations/configuration.md](../operations/configuration.md)) |
| Sweep                         | every 24 hours, on both sides                                                                          |
| Staged files                  | Unfinished references expire after a day. Each node frees unused bytes independently                   |
| Account ledger                | Keeps all entries. Each append names the expected head                                                 |
| Files on a device             | a cache evicted by last use and size; files that wait to be sent stay (`file-retention.js`)            |

## Changing the model

1. Edit `storage-schema.js` and its `.d.ts`.
2. Decide kind, sync policy, indexes and encryption in that one place.
3. Register personal collections in `personal-registry.js`.
4. Extend `test/storage-schema-logic.js`.
5. There is no migration: an incompatible root is refused with "uses an
   unsupported format; remove it to start fresh". Say so in the changelog.
