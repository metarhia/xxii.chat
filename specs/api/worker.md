# Worker API

Tabs call the Service Worker over a MessagePort. Argument and result types
are in the `.d.ts` next to each module; this page says what exists and what
it is for. `?` marks an optional field. Only `cache` is registered
independently of the unlocked account services.

When the app locks, the worker drops its keys and stops the account's
services, and the tabs reload into the lock screen. Locking itself is not a
Metacom unit: `session-client.js` sends `xxii:session` messages to
`worker-session.js`. The operations are `status`, `unlock`, `resume`,
`join`, `lock`, `protect` and `verify`. Failures give `{ code, message,
retryAt? }` in `error`. Codes include `ELOCKED`, `session/wrong`,
`session/wait` (retry at `retryAt`), `session/unprotected`, `session/other`,
`session/expired`, `session/none`, `session/client`, `session/unsupported`
and the fallback `session/error`.

`cache/current` gives `{ id, version, contract }` or null before the first
install. `cache/check` checks for a release and returns the installed
one. `cache/features` returns `{ contract, protocol }`. The current worker
contract is 11 and the sign-in protocol is 1.

A call of a method the worker has not registered goes on to the node only
for the node's units `admission`, `call`, `ice`, `presence`, `signal`,
`stream` and `video`: the Metacom option `forwards` of the worker's proxy
checks `NODE_UNITS` of `owner-lifecycle.js`. Any other call, also while
the worker starts, locks or its storage owner ends and its own units are
gone, is answered at once with 503 `Service Unavailable`, as when the
worker is not reachable, and the uploads it lists end with the same error.
Introspection does not list the node's other methods.

The worker takes responsibility for `call/leave` as soon as the tab sends
it. It calls the node on the current connection, so closing the tab cannot
cancel the departure. If the connection is down it returns `sync/offline`
and never queues a departure for a later connection.

A refusal of a unit of the account services reaches the tab with its own
`code`: `family/reason`, or the catalogue key of a text. Any other failure
has code 500, or 408 after a time limit, and a reply of the node keeps its
code. The tab chooses its text by the code, never by the message.

A tab lists the uploads a call reads in the option `streams` of the call,
as in `api.hold(args, { streams: [id] })`. A listed upload goes where its
call goes: they reach the node together or fail together. An upload that no
call to the node lists stays in the worker. When the account's services stop, on a lock or at the end of the
storage owner, the worker closes its connection to the node before it
removes their units. If removing a unit fails, the worker still removes
the remaining units and runs all stop hooks. It reports the first failure.

## Data units

| Unit         | Methods                                                                                                                                                                               | Purpose                                                                | Module                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------- |
| `chat`       | `page`, `history`, `send`, `found`, `profiles`, `cancel`, `retry`, `search`, `summary`, `mark`, `pins`, `files`, `members`, `member`, `forget`, `catalogue`, `list`, `storageDetails` | Lists of chats: pages newest first, sending through the outbox, unread | `chat-lists.js`                       |
| `direct`     | `state`, `list`, `invite`, `invitations`, `withdraw`, `inspect`, `request`, `accept`, `decline`, `cancel`, `block`, `unblock`, `remove`, `remote`, `signal`, `dial`                   | Contact invitations and direct conversations                           | `direct-service.js`, `mesh-routes.js` |
| `personal`   | `state`, `query`, `mutate`                                                                                                                                                            | Collections shared by the account's devices                            | `personal-sync.js`                    |
| `localprefs` | `state`, `page`, `privatePage`, `write`, `writePrivate`                                                                                                                               | Settings of this installation; private ones are encrypted              | `local-preferences.js`                |
| `conflicts`  | `list`, `describe`, `resolve`                                                                                                                                                         | Competing versions of a record                                         | `conflict-service.js`                 |
| `accounts`   | `state`                                                                                                                                                                               | Verified account list                                                  | `list-accounts.js`                    |

`accounts/state({ userId, head, seq, scope? })` returns the verified
account state. It uses the local account for self and checks the cached
list against the requested position for others. Malformed arguments give
`account/invalid`.

A full device uses `direct/invite` online to get `{ link, hash, expires }`.
Only this reply includes the link. `invitations` lists unexpired hashes and
expiry times issued on this device. `withdraw({ hash })` cancels an unused
invitation and returns `{ hash }`. The node may already have spent it.
`inspect({ link })` checks the [invitation](../features/chat/two-nodes.md)
locally and returns
`{ peer, endpoint, expires }`. It makes no connection.

`request({ link })` signs a request bound to that invitation alone.
`request({ peer })` is for the same node. `accept` and `decline` act on an
incoming request, `cancel` on an outgoing one. These actions and
`block`, `unblock`, `remove` take
`{ conversation }` or `{ peer }`. Pass `expected: { userId, deviceId }` to
reject an action after switching accounts (`direct/changed`).
`cancel` and `decline` return `{ conversation }`. The other changes
return the conversation view. A missing pair gives `direct/unknown`
and a change in the wrong state gives `direct/state`. `accept`, `block`,
`unblock` and `remove` first wait for the block record of the contact, so
a record not yet read does not count as a block there. Offline changes
wait on this device. After removal you can issue a new invitation or
open a still valid link from the contact, including one for a new home.
Earlier links you made no longer work for this contact. Unblock before
removing or restoring a contact. The issuer accepts in the same conversation.

`direct/state` returns `{ state, code, userId?, deviceId?, conversations?,
last? }`. Each item of `list` gives `{ conversation, chat, peer, state,
sent, blocked, foreign, keyChanged, pending? }`. States are `requested`,
`incoming`, `open` and `removed`. A waiting introduction keeps `sent` false.
An outgoing replacement keeps the old state with `pending: true` until
accepted or cancelled. For a foreign `open` pair with `sent: false` and
no pending request, the chat shows an unconfirmed acceptance. If the
opener cancelled before the answer arrived, either person can invite
again. A new link can be opened while the old answer awaits confirmation.
The worker alone connects to a verified foreign home. A changed node key
or replica gives `node/key-mismatch` in `last`.

`direct/remote({ conversation })` reports whether a foreign route exists.
`signal({ scope, to, data })` sends a mesh signal on that route or returns
`false` without a ready route. `dial({ conversation, method, args })`
passes `start` and the permitted follow-up methods to the
[guest call](server.md#call) and returns the node reply. The initiating
tab owns the call and endpoint. Another start gives `call/exists` and
an unavailable binding gives `guest/unavailable`. Replies arrive as
`direct/signal` and `direct/call`.

### Chat pages and changes

The list methods of `chat` (types in `chat-lists.d.ts`) read the copy of a
list on this device and fill its holes from the node.
`page({ chat, before?, after?, around?, limit? })` accepts at most one
bound and returns `{ chat, items, related, head, missing, more }`.
`around` is an operation id. The default limit is 50, the maximum 100,
also for `files`. Bad bounds or limits give `chat/invalid`. A pending group
request or a storage device gets an empty page. For direct chats, `page`
gives messages and cards, including waiting ones, in signed time and id
order with their verified changes. Use an `opId`
for `before`, `after` or `around` in this order. Numeric bounds read by
local position. `history({ retry? })` and the event `chat/progress` give
`{ complete, total, problem }` for this device's direct chats. The problem
is empty, `space` (resume with `retry: true`) or `rewritten` (the affected
copy is kept and loading stops). A full device opens each entry by the
named commit, asking `chats/find` for missing keys. A storage device
verifies and stores entries without opening or sending them.

For other chats `page` gives verified items in ascending order, then
pending, failed and unconfirmed ones, with `related`: changes of the items and
targets outside the page. It answers from the copy at once and waits for
the node only when the copy has nothing to show; newer entries, filled
holes and changed states follow as `chat/changed`, whose `targets` are
the opIds of messages whose state changed. Its optional `related` holds
verified changes already stored for messages now arriving over the link.
The device derives states from stored change entries (`chat-states.js`).
The node's states only bring the entries they name. A change goes to the tab
only when `changeAllowed` lets its author make it; one whose target is not
known yet waits. An older page refreshes its states in the background.
Direct chats fill in the background, 50 positions per turn, from each
chat's head to its oldest missing position. For other chats, while the
head is ahead of the copy, the worker follows: it loads the page
after the copy, or the newest page of a chat that is open or small, and
compares again after each load. Without progress it tries again while
online, from one second up to a minute apart. A gap far back is loaded
when the chat is read there. A group whose role is not known asks the
node's `heads` once per subscription and loads its newest page.
When a page advances the copy, the worker tells the tab its positions
even if a roster proof already brought those entries.
`more.after` of a page is true only when the copy holds entries after it.
The worker checks each entry against the account list of its author for
the period the node gave it. It reads the lists of other accounts with
`account/read` for the chat and keeps them (`list-accounts.js`); an entry
that does not verify is not shown. `pins` pages the pinned messages.

- `search({ chat?, text, cursor?, limit? })` searches the copy for
  nonblank text up to 256 characters. It gives `{ items, cursor }`, 20
  results by default, up to 100. Continue until `cursor` is null.
- `summary({ chats? })` gives `{ items }` for up to 100 named lists.
  Without `chats` it omits comment lists. `mark({ chat, seq })` takes a
  positive position and gives `{ seq, shown }`.
- `pins({ chat, after? })` and `files({ chat, before?, limit? })` give
  `{ items, next }`. Pass the next position as the respective bound until
  zero. `forget({ chat })` returns true.
- `storageDetails({ id, cancel? })` returns usage rows by decreasing size,
  or null if unavailable. A new scan replaces the tab's previous scan.
  `cancel: true` stops a matching scan and returns null.

`send({ chat, type, body, target?, files?, delay? })` stores the item in
the outbox and returns `{ opId }`. Up to 64 files may accompany an entry.
`cancel` and `retry` take `{ chat, opId }` and return a boolean. On a
storage device these three methods, `found`, `search`, `mark`, `pins` and
`files` give `auth/denied`. The tab empties its stored draft after a send.
A `call` card takes `body.call` as its opId. A `delete` may wait up to a
minute (`delay` in milliseconds), even across a restart. Until then the
message is hidden with the status `pending` and `cancel` removes it.
The outbox seals, signs and appends alone. Files
upload apart from sending: the item waits as pending, the later ones of
its chat go, and four chats send at once. `entry/key` makes it seal again
with the preferred key, up to three times. A refused item, or one with a
lasting error of its files, stays `failed` until `retry` puts it back in
the outbox or `cancel` drops it; it carries the refusal in `code`. An item
that goes round 16 times without being sent fails with `chat/stuck`. A
lost connection or a time limit leaves it pending. A subscription that
breaks off while connected is made again after 1 s, then up to a minute
apart.
An own direct item has `delivered: true` once the contact's device has
acknowledged it. This flag survives a restart and is independent of the
item's `status` and position in the node's list.
`chat/changed` and `chat/summary` tell all tabs; the summary of comments
counts their entries and no unread. `forget` removes the copy, the
states, the outbox items and the keys of a chat from this device.

Groups use the same methods. `found({ mode, writers })` rejects a
closed chat with `leaders` as writers (`chat/invalid`). For a valid pair,
the worker chooses the salt and sends `members` that adds the founder as
owner, with `body.founding` `{ mode, writers, founder, salt }`, to
`chat:<mode>:<id>`, whose id is `chatIdOf` of `chat-entry.js` for that
founding, and returns `{ chat }`; the tab then sends `about`. `founding`
goes only with the first `members` entry of a chat. Until the node stores
the founding the chat is only on this device: the worker asks the node
nothing else about it, its pages show what the device holds, files of its
items are sealed but not put to the node, and its other items wait. When
the node refuses the founding they fail with `chat/unfounded`. Use
`forget` to discard the chat. A founding cannot be cancelled. The worker
sets `prior` when appending `members` so a retry after `entry/prior` uses
the newest roster. An `about` names in `target` the `about` it replaces: the tab
passes the summary's `prior`, which is the own `about` still waiting or
else the newest one the node holds, `''` for none. When another leader
changed it meanwhile, the node refuses with `entry/prior` and the item
fails with the person's text; of two refused own ones only the newest
stays, and the next save, with the new `prior`, drops it. An `about`
takes a new picture as the only file of `send` or keeps the current one
in `body.picture` without files. The summary of a group carries the own
`role`, the opened `about`, `prior`, `by`, the
account that added this one, and `since`, the position of that entry.
The mode is in the scope. The worker sets `waiting: true` for every
invitation until the account accepts that membership. All devices check
`since` in the personal collection `accepted-groups`. Only **Accept**
writes it, including for invitations from contacts.
The summary of every chat with a roster, open chats
and feeds included, carries `writers` from the verified founding (`all`
until it is read) and the newest `about` of an owner or admin. After
`chats/removed` the role is null and the copy stays until `forget`. In a
closed group an entry from before joining has no body and the code
`chat/before-joining`.
`members({ chat, after? })` returns `{ items, next }` by account id from
the node, 256 at a time, or from the device offline. For an ordinary or
closed group `member({ chat, userId })` returns the verified local
`{ role, since }` or null. Other scopes give `chat/invalid`.

A `profile` entry carries the picture of its author in a list.
`profiles({ chat, authors })` gives up to 64 authors of a list, a comment
list included, as `{ items: [{ userId, picture, op }] }`, only those that
have one, each by the newest `profile` of the account there; `picture` is
`null` when the person removed it. The worker asks `chats/authors` once in
a session for each author, checks that the entry at the position the node
names is a `profile` of that account and verifies it as any entry;
`chat/profiles { chat, items }` tells newer ones as entries arrive. Right
after an own `message` is in the outbox the worker writes the own
`profile` if it is missing or the picture differs. The worker copies
the picture from the personal `profile` record or uses `null` for none.
It skips this step if the picture is local, while the personal list is
being read or while another profile entry waits. It checks one list at
a time without delaying messages. The latest `profile` applies to every
message by that author. A picture that cannot
be copied goes after a later message.

`catalogue({ after?, limit? })` gives the open chats the node shows, up
to 64 a page, as `{ items: [{ chat, shown, writers, about }], next }`. For
each card the worker reads the roster, whose first page carries the
newest `about`, and gives only what it verified; it reads four cards at
a time, mostly with one node call each, two when the node names a newer
`about`. The writers follow the node's `shown` until the founding is
read. `list({ chat, shown })` lets an administrator of the node show or
hide a founded open chat. Following is the personal collection
`subscriptions`, whose key is the scope; the node keeps no followers.
After each sign-in, including one after admission on the same connection,
the worker subscribes again. It reads the rosters of open chats watched
by tabs and of followed chats, one page of subscriptions at a time. This
gives the session the latest heads and future changes. A newly followed
chat gets the same read. Only successful reads count toward the limit of
one per subscription. A tab's ten-minute watch starts when a page arrives,
so waiting for admission does not use it up. A chat the account follows or
leads keeps receiving changes after that. The worker also reopens entries
waiting for a key at sign-in.

The device keeps its own roster of a group, derived from verified
`members` entries in the order of `prior` (`membersRule`); a newcomer
walks them back from the newest. The node can tell the role, or store the
founding, before the device has verified the roster. Only the founding
goes with `prior` 0: every other `members` item and the key of a closed
group wait for the verified roster, on the founder's device too, and
`waits` is `sync/offline` while it cannot be read. Each time new entries
make the verified roster whole, however they came, the worker at once
tries the items of the chat whose `waits` is `sync/offline` or
`keys/none`, and once when the roster stops with a problem. Otherwise they
are tried when their retry time comes, after 1 s and up to 5 min apart,
and after a reconnect. After the account was removed they fail with
`chats/forbidden`. Leaving a request that is not accepted takes `prior`
from the node's head and reads no roster. An open chat also has a roster,
but readers need no membership. The first `members` entry must be the
founding whose hash is the chat id, and each later one names an earlier
position in `prior`, or the roster stops with `entry/founding`; without a
verified roster the items fail with it. The roster of a closed group or
the two accounts of a direct chat and their account lists decide who gets
a key (`list-key-chain.js`). In a closed group the device seals with the
newest key for the current roster and account key numbers. In a direct
chat it uses the smallest current unbroken `commit` in ASCII order. It
opens each entry by the commit it names. If a new key is needed the device
first writes a `keys` entry with an envelope for each account. A `members`
entry changes the roster for the next key. After an addition the sealed
entries wait until that entry is stored. Once a day and after a refusal,
the device asks `chats/keys` for the preferred key and the account key
numbers. A refused key is dropped and made again. Every full device of the
account opens every key its account got. The key of an entry from before
joining is not asked for.

### Personal data, preferences and conflicts

`personal/state` returns `{ state, code, stream, seq, scope?, userId?,
deviceId? }`. Both `query` and `mutate` accept `expected: { scope,
deviceId }` to reject a change of account (`personal/changed`).
`query({ entity, target?, targets?, after?, limit?, expected? })` returns
`{ items: [{ id, value }], next }`. A page defaults to 256 items, with
the requested limit clamped to 1 through 512. Missing ids give null values.

`personal` gives tabs only collections of the scope `portable` of
`personal-registry.js`. `query` reads the opened values of this device:
one `target`, up to 256 `targets`, or a page with `after` and `next`.
Collections with `newest` in the registry, that grow without a bound,
come newest first: saved messages, followed threads, recordings and the
watch history. `personal/changed` names the changed `ids` with the
`stream` of this worker start and its `seq`, which `state` also gives. A
tab holds what it has read and reads only these `ids`; a new `stream` or
a missed `seq` makes it read again what it holds. It loads further pages
on demand and asks by key whether one item is there
(`personal-state.js`).
`mutate` takes `{ entity, target, fields }` or `{ entity, target, gone:
true }`, alone or as `{ batch }` with 1 to 256 changes. The result is
`{ id, state }` or an array of these in order, with `state` equal to
`committed` or `unchanged` on this device. An invalid batch gives
`personal/shape`. A file field takes a file held with `protectedfiles/hold`,
`{ local, name, mime, size, ... }`, shown so until the node holds the
record, and then its sealed file item. A tab never writes a file item
(`personal/files`). For a stored profile photo or recording, `query`
includes `operation` in the returned value alongside the file field.
This identifies the current entry for a read and stays out of the signed
fields. The file is sealed on the device and put under the
operation of the `set` before the entry goes, and a break goes on after
a restart with the same operation and key. A later `set` copies the
stored file on the node from the living entry, without bytes and with
the same key. `sourceOf(entity, target)` of `personal-sync.js` gives
the stored files of a record with the entry that holds them, as the
source of a copy or a file link. The change waits in
the outbox and goes to the node as a `set` of the whole record on its
living entry, or a `remove` (`personal-sync.js`, format in
`personal-list.js`). When another device wrote the record in between,
the node answers `entry/prior`; the device reads that entry and sends
its change again on top of it, so changes of different fields on two
devices both stay, and of one field the later stamp holds. A new device
reads the index of living names, checks it against the newest
checkpoint and the entries after it, and reads only the living entries;
until that read is done `state` is `reading`, and a list the node
shortened gives `failed` with `personal/index`. After that it reads only
the entries after its head, on a connection and on `chats/head` of the
personal list, and tells the tabs what it applied page by page, also
when a read breaks off. That read is made again after 1 s, then up to a
minute apart while connected. An own change the node stored ends when the
device has read past it, also if another device replaced it meanwhile.
A full device writes a checkpoint after an hour
of writes and after a full device is added. A removal of a record whose
first `set` went out waits for that entry and then removes it, also
after a restart; one that never went out only cancels it. A send in a
chat removes its `drafts` record. When sharing recordings across devices,
the worker writes `recordings` as a recording finishes, is
renamed or deleted, and once 30 s after the start for those finished while
it was not running (`file-recordings.js`).

`localprefs/state` gives `{ binding, user, version }`. Pass that binding
to `page({ binding, group, after?, watch? })` with `install` or `account`,
or to `privatePage` without `group`. Both give `{ items, next }` with up
to 16 key and value pairs. `write` and `writePrivate` take `{ binding,
key, value, previous? }` and return `{ version }`. A null value removes
the preference. A stale binding fails the call. If saving a record fails,
the worker keeps the original error as `cause` and sends the tab the
message `Could not save local preference`.

`conflicts/list({ cursor? })` gives `{ items, cursor }`, up to 100 at a
time. `describe({ id })` returns `{ conflict, offered, saved, refused }`
or null. `resolve({ id, key, strategy, resolver?, prefer?, value? })`
returns `{ status, head }` (`kept` or `resolved`), or
`{ error: { code, message, changed } }`. A changed key gives `ECONFLICT`
and an unavailable strategy gives `EINVALID`.

## File and media units

| Unit             | Methods                                                                                                                                                         | Purpose                                  | Module                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------- |
| `protectedfiles` | `hold`, `fetch`, `details`, `cancel`, `evict`, `state`, `configure`, `settings`, `share`, `sharedLink`, `sharedLinks`, `unshare`, `unshareAll`                  | Files of chats and of the personal scope | `file-service.js`      |
| `recordingstore` | `list`, `meta`, `open`, `stage`, `reference`, `write`, `pause`, `resume`, `close`, `abort`, `poster`, `finishEdit`, `discardEdit`, `repair`, `rename`, `remove` | Local recordings                         | `recording-store.js`   |
| `studiostore`    | `settings`, `assets`, `save`, `begin`, `append`, `finish`, `cancel`                                                                                             | Studio scenes, images, clips and music   | `studio-store.js`      |
| `chatfiles`      | `upload`, `download`, `have`                                                                                                                                    | Local attachments                        | `local-attachments.js` |

`chatfiles` identifies a file by `{ checksum, size, mime? }`, up to 10 MiB.
`have({ files })` checks the first 64 and returns the available checksums.
`upload` adds a stream `id` and optional `expected: { userId, deviceId }`
and returns true after checking the digest. Up to four writes run at once.
`download` adds `id` and optional `offset` and `length`, returning
`{ id, size }` for the stream or 404 (`files/missing`).

`protectedfiles/hold({ stream, chat, size })` gives `{ local }` before
`chat/send`. Size must match the stream and be between one byte and 256 GiB
(`files/size`). `fetch({ chat, operation,
blob, size })` gives `{ state, code? }` with `complete`, `unavailable`,
`cancelled`, `failed` or `quota`. `cancel` and `evict` take `{ chat, blob }`
and return `{ cancelled }` and `{ evicted }` respectively. `settings` and
`configure(patch)` return the current settings. The worker keeps the
bytes across restarts until the message is stored or cancelled. An unused
handle expires after a day. The device evicts the least recently used
files at its cache limit. Opening a file fetches it from the node or a
linked device if needed.
`/protected-files/<blob>/<name>?chat=<scope>&op=<opId>&type=<mime>&size=<n>`
serves one. The node checks the entry `op` that lists the file. The size
comes from that entry. Without a size the worker only streams the file.
A ranged `HEAD` returns the same range headers as `GET` without reading
chunks or starting a download. A file that may still arrive is answered
with 503 and `Retry-After`: the node is away, or does not have the entry
yet. A file that the node no longer holds for an entry it has, and no
linked device gives, is answered with 404, as any other refusal. While a
message waits, the worker seals and uploads its files. `state` gives
`{ state: 'ready', settings, bytes, limit, active, sending }` or `{ state: 'no-access', settings }`. Downloads
appear in `active`, uploads in `sending`. Invalid references give
`files/scope`, `files/blob` or `files/operation`.
`protectedfiles/sending` counts file bytes, excluding encryption tags,
details and manifests. On retry the first update includes the parts the
node confirmed again. A failure or cancellation reports `stopped`.
`protectedfiles/progress` reports a file coming in.

`share`, `sharedLinks` and `unshareAll` take `{ recording }`; `sharedLink`
and `unshare` take `{ hash }` (`file-shares.js`). `share` gives
`{ hash, url, linked }`, or null while the recording's `recordings` record
is not yet stored: it then keeps the recording in the personal list
whatever the settings. A missing recording gives `files/missing`.
The dialog repeats `share` only until it receives a hash. A link is a
`shared` record with a copy of the file by address. The node links its
entry by the token's hash. While `linked` is false the dialog repeats
`sharedLink` with that hash. It returns the same shape as `share` or null.
`sharedLinks` returns all `{ hash, name, blob, url, at }` items for the
file. `unshareAll` returns the number it tried to withdraw. `unshare`
removes the record and returns true when the node confirms withdrawal.
Otherwise it returns false and keeps
the hash in the local `file-unlink` queue for the next connection.

`protectedfiles/details` takes exactly `{ blob, details, token }` or
`{ blob, details, chat, operation }`. The worker checks the format of
each field and rejects extra fields (`files/invalid`). It reads the local
copy first, then asks the node with the same size limit as the watch
page. The result is the stored UTF-8 text, still sealed for a private
video, or `null` if missing. The tab keeps the file key.

### Local recordings and studio assets

`recordingstore` takes a `recording` id for every method except `list`
and `repair`. A stream `id` belongs to the calling tab. Up to eight
recordings may be open. Metadata has a 32 KiB limit and a new title
must be nonblank and at most 512 characters. A refusal that the tab
shows has its catalogue key, such as `recording.error.empty`, as `code`.

| Method                      | Other arguments                                | Result                                                             |
| --------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| `list`                      | `{ after?, limit? }`, 64 by default, up to 100 | `{ items, next }`                                                  |
| `meta`, `reference`         |                                                | Finished metadata or binary reference respectively, otherwise null |
| `open`                      | `{ meta }`                                     | `{ meta, draft: { namespace, id } }`                               |
| `stage`                     | `{ size, duration?, slot? }`, up to 64 MiB     | `{ offset }`                                                       |
| `write`                     | `{ id, duration? }`, up to 16 MiB              | `{ size }`                                                         |
| `pause`, `resume`           |                                                | `{ meta }`                                                         |
| `close`, `abort`            | `{ duration?, people?, mime? }`                | `{ meta }`                                                         |
| `poster`                    | `{ id }`, JPEG up to 2 MiB                     | `{}`                                                               |
| `finishEdit`, `discardEdit` | `{ duration }` for finish only                 | `{}`                                                               |
| `repair`                    |                                                | `{ repaired, failed }`                                             |
| `rename`, `remove`          | `{ title }` for rename only                    | Boolean                                                            |

`studiostore/settings` returns `{ owner, revision, values }`. Pass `owner`
on every other call. `assets({ owner, after? })` gives `{ items, cursor }`
in pages of 64. `save({ owner, revision, values, remove? })` requires the
current revision (409 if changed) and at most 128 KiB of settings.
It gives `{ warning }`. Settings over the limit, a busy store and another
account are refused with the catalogue key of the text as `code`:
`studio.error.limit`, `studio.error.busy`, `studio.error.account`.

`begin({ owner, name, type, size })` returns `{ upload }`. Two uploads
can be open at a time. Images, audio and video have limits of 10, 50
and 200 MB respectively.
`append({ owner, upload, offset, id })` takes the next 4 MiB block or
the remainder by stream and returns `{ offset }`. `finish` and `cancel`
take `{ owner, upload }`. The former returns `{ id, checksum, name, type,
size, url }` and the latter true. An idle upload expires after two minutes.

File transfers use Metacom streams. High rate writes of recordings go
through the tab's storage worker with the owner commands
`recording/write` and `binary/blob` (`storage-commands.js`).

## Account and connection units

| Unit                         | Methods                                                                                                                                                                                                                                            | Purpose                                           | Module                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------- |
| `identity`                   | `state`, `ready`, `identity`, `capabilities`, `membership`, `credential`, `sign`, `upstream`, `reset`                                                                                                                                              | Public part of the account; limited signing       | `identity.js`                |
| `devices`                    | `overview`, `rename`, `recoveryPrepare`, `recoveryRegister`, `recoveryVerify`, `transferPropose`, `transferAccept`, `transferComplete`, `transferCancel`, `leave`, `leaveDismiss`, `retire`, `recoveryExport`, `recoveryReview`, `recoveryRestore` | Linked devices, recovery, admin transfer          | `device-settings-service.js` |
| `link`                       | `state`, `invite`, `join`, `acceptOffer`, `declineOffer`, `approve`, `terms`, `cancel`, `dismiss`, `peers`, `retryLink`, `inbound`, `mergePreview`, `mergeStatus`, `revoke`                                                                        | Link a device, revoke it                          | `pairing-service.js`         |
| `uplink`                     | `state`, `switch`, `retry`                                                                                                                                                                                                                         | The selected node, change it, try again           | `selected-upstream.js`       |
| `nodehistory`                | `overview`, `findings`, `noticed`, `check`, `trust`, `clock`, `confirm`, `confirmations`, `endorse`, `restart`, `run`                                                                                                                              | Signed history of the node, findings, its clock   | `node-history.js`            |
| `peerchat`                   | `devices`, `frame`                                                                                                                                                                                                                                 | Own unconfirmed entries with linked devices       | `chat-peers.js`              |
| `peerfiles`                  | `replyHave`, `serveHave`, `openTransfer`                                                                                                                                                                                                           | Serve ciphertext to a peer                        | `protected-file-links.js`    |
| `peerbinary`, `peertransfer` | `manifest`, `readRanges`, `release`; `reply`                                                                                                                                                                                                       | Serve and read binaries over a mesh link of a tab | `peer-transfer.js`           |
| `cache`                      | `check`, `current`, `features`                                                                                                                                                                                                                     | Release and protocol versions                     | `worker.js`                  |

### Identity, devices and pairing

`identity/state` gives `{ state, code, reason, missing, protocol, suite,
persisted, isNew }`. `ready` waits for startup and returns that snapshot.
`identity` gives `{ userId, deviceId, descriptor, genesis, createdAt,
enrolled, fingerprints }` or null. `capabilities` returns
`{ protocol, suite, supported, missing, identity }`. `membership` gives
`{ state, code }` and, when ready, `userId`, `head`, `seq`, `number`,
`admin`, `devices`, `removed` and `recovery: { registered }`.
`credential({ scope })` gives `{ v, descriptor, userId, seq, head, scope }`.
An empty scope or one over 256 characters gives `peer/scope`.
`reset({ confirm: 'reset-identity' })` returns the new snapshot and
rejects any other confirmation with `identity/confirm`.

`devices/overview` gives `{ labels, transfer, leaves }`.
`rename({ deviceId, name })` returns the id and normalized name, up to
32 Unicode code points (`device/name`). The other device operations are
as follows.

| Method             | Arguments                             | Result                                                          |
| ------------------ | ------------------------------------- | --------------------------------------------------------------- |
| `recoveryPrepare`  |                                       | `{ package, fingerprint }`                                      |
| `recoveryRegister` | `{ package }`                         | `{ fingerprint, eventId }`                                      |
| `recoveryVerify`   | `{ package }`                         | `{ fingerprint, registered, matchesSign, matchesEnc, isValid }` |
| `transferPropose`  | `{ to }`, another present full device | `{ transfer, to }`                                              |
| `transferAccept`   | `{ transfer }`                        | `{ transfer }`                                                  |
| `transferComplete` |                                       | `{ phase, eventId? }`                                           |
| `transferCancel`   |                                       | `{ phase: 'idle' }`                                             |
| `leave`            |                                       | `{ requested, delivered }`                                      |
| `leaveDismiss`     | `{ deviceId }`                        | `{ deviceId }`                                                  |
| `retire`           |                                       | `{ retired, kept }` counts                                      |

The managing device cannot leave (`leave/admin`). A missing or stale
offer gives `transfer/unknown` or `transfer/stale`. An inactive or storage
target gives `transfer/inactive` or `transfer/kind`.

`devices/recoveryReview({ credential?, userId?, bundle? })` gives
`{ userId, devices, fresh }`. Supply a user id or a backup that names it.
With the code it tries the current account list (`fresh: true`).
It can fall back to the backup (`fresh: false`). `recoveryExport` gives
backup text `{ v: 2, texts, periods }` up to 4 194 304 characters
(`recover/size`). `recoveryRestore` requires the credential and `expected`,
the current local user id, and takes an optional list of device ids to
`keep`. It returns `{ userId, from }`. A changed local account gives
`identity/changed` and an invalid selection gives `recover/keep`.

`link/state` returns `{ flow, incoming, peers, notes }`. The following
operations also return this view.

- `invite({ method, transport?, device?, ttl?, withCode? })` accepts `qr`,
  `link` or `code` (`pairing/method`). Transport defaults to `server`.
  `mesh` needs a code, the managing device and a reachable peer.
- `join({ text?, code?, policy, addresses? })` and
  `acceptOffer({ policy, addresses? })` take `merge` or `replace`
  (`pairing/policy`). `declineOffer` takes no arguments.
- `terms({ kind })` sets `full` or `storage`.
  `approve({ rev, mergeRevision?, sas?, fingerprint?, addresses? })`
  approves the reviewed terms. `cancel` stops pairing and `dismiss`
  clears a finished flow.

`mergePreview({ addresses? })` returns counts or null. `mergeStatus`
gives the current merge state. `peers({ devices, notes? })` takes up to
16 valid devices and returns `{ count }`. `retryLink({ device })` gives
`{ sent }`. `inbound({ from, kind, id, text? })` handles a mesh message
with no result body (`pairing/inbound` for bad input).
`revoke({ deviceId })` returns `{ action, eventId, head }`, refusing
self-removal (`admin/self`).

### Connections and history

`uplink/state` gives `{ endpoint, status, review, stale, pinned }`.
`switch({ endpoint, approved: true, fingerprint? })` changes the selected
node and returns `{ endpoint, status }`. `retry` returns a boolean.

`peerchat/devices({ devices })` takes the first 32 and returns the number
of sessions. `frame({ from, text })` returns a boolean, with up to 120
frames per minute per session.

`peerfiles` takes `{ device, scope, operation, blob }`. Add `ids` (up to
256 distinct digests) to `serveHave` for `{ ids }`, and both `request`
and `ids` to `replyHave` for a boolean. `openTransfer` takes one `id` in
addition to the common fields and returns `{ token, reference }` or null.
Up to four outgoing transfers run at once. The 20 s grant allows
`peerbinary/manifest` and `readRanges` as for
[server transfers](server.md#globalstorage-file-transfers).
`peerbinary/release({ token })` gives it back.
`peertransfer/reply({ request, result?, error?, stream? })` returns a
boolean indicating whether the tab answered a pending request.

Chat and personal copies verify and store proof links together with full
entries. A link alone leaves a hole in the copy. Only full entries update
views and trigger notifications. The worker fetches the content when a
page, read mark or personal value needs it.

The identity unit never returns private key bytes. `sign({ data })` takes a
base64url handshake input up to 72 characters (`identity/sign-input`)
and gives `{ signature }`. The limit is 64 signatures per 10 seconds
(`identity/rate`). `upstream` gives the
sign-in state with `clock`: `{ code: 'ECLOCK', time }` after the node
refused a record for the clock of this device, until the worker restarts,
else `null`; `storage/clock` tells the open tabs.

`nodehistory` keeps one chain of the node's [signed
history](../features/chat/signed-history.md) for each node address: the
storage the node runs, the trusted key, the highest verified key version,
the newest record accepted and at most 64 findings (types in
`node-history.d.ts`). After each sign-in
and each `periods/closed` it compares the node's newest record and the path
down to the kept one; a contradiction becomes a finding, tells the tabs
`nodehistory/finding`, and the kept record stays. `findings` lists them.
`noticed({ id })` marks a finding shown and is true only for the first tab.
`check({ chat, seq })` proves one
entry against the kept record and gives `{ result, period, start?, end?,
proven?, reason? }`. On success `proven` is `entry` for the content or
`link` for the position of an erased entry. The result is `valid`, `open`,
`invalid`, `unknown`, `missing` or `offline`; `chat/page` checks an opened
chat this way once a day, with the record its newest checked entry names.
`overview` gives the node in use or the last one, its storage, the newest
kept record and the findings. `trust({ node })`, only on the person's
request, starts a new chain for the node in use from the key and the newest
record it gives now, if they verify. It returns `{ node, trustedAt,
record }` and marks the findings with the time of this decision.
An invalid record gives `periods/unverifiable`.
Trust starts a resumable comparison of the personal list and stored chats.
For a replaced copy, `chat/changed` with `reset: true` tells open tabs to
discard the old rows and read the newest page. The outbox resends missing
entries signed here with the same text and operation even on retry.
A refused message stays failed. A refused personal change sends
`personal/refused` with `{ code }` so the tab shows a sync error.
`clock`, `confirm` with the time of this device, `confirmations({ before? })`
and `run` (the node's `check`, including `damage`) return the
[periods replies](server.md#periods-hashes-of-periods) for administrators.
`endorse` returns `{ signed }` and `restart({ reason? })` gives `{ seq }`.
A reason over 1 024 characters gives `periods/invalid`.

`nodehistory/clock` passes on its `periods/clock`. On the managing device
of an administrator `endorse` signs the versions of the node's key that
this device has not signed, and `restart({ reason })` signs that the
node goes on from its newest record; both use the device's own key. After
a `rollback` or `conflict` the worker passes the kept record to the
node's `notice` once.

## Page requests served by the worker

| Path                       | Answer                                            |
| -------------------------- | ------------------------------------------------- |
| Shell files                | From the release the tab belongs to               |
| `/recordings/<id>/<file>`  | Local recording with byte ranges                  |
| `/protected-files/<blob>`  | A file of a chat with ranges (`file-playback.js`) |
| `/studio/assets/<id>`      | Local asset (`studio-store.js`)                   |
| `/watch-files/<blob>`      | Verified ranges from storage or the watch page    |
| `/watch-files/<blob>/<id>` | Manifest, file details or a chunk by digest       |

## Adding a worker method

1. Add it to the service in `application/static`, with its type in the
   `.d.ts`.
2. Check the account lease before and after every `await` that can span an
   account switch or a lock; use the `signal` you get.
3. Never trust the tab with authority: validate arguments as for a network
   call, and never return key material.
4. If old tabs could misunderstand the change, raise `WORKER_CONTRACT`.
