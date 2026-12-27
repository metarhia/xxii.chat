# Account protocol

Version 1, suite `xxii-md-v1`. The modules are in `application/static` and run in the
browser and on the node. Limits are constants at the top of each module.

## Encoding

Code: `canonical.js`.

- JSON text in UTF-8: keys sorted and matching `[a-z][A-Za-z0-9]{0,31}`, no spaces,
  numbers are integers from 0 to 2⁵³ − 1, strings well formed and in Unicode NFC,
  nesting up to 6.
- Bytes are base64url without padding; ids are lowercase hexadecimal.
- A reader parses, encodes again and refuses the input if the text differs. Size is
  checked before parsing, exact field names before any use.
- The input of every signature and key derivation, and of the hashes that make ids, starts with `xxii/v1/<purpose>` and a zero
  byte. Purposes are a fixed list, so a signature for one purpose is never valid for
  another.

## Suite

Code: `suite.js`, `hpke.js`.

| Purpose        | Primitive                                                        |
| -------------- | ---------------------------------------------------------------- |
| Signature      | Ed25519. A non-canonical `S` is refused                          |
| Key agreement  | X25519. Keys of small order and an all-zero secret are refused   |
| Hash, MAC, KDF | SHA-256, HMAC-SHA-256, HKDF-SHA-256                              |
| Encryption     | AES-256-GCM, nonce of 96 bits, tag of 128 bits                   |
| Key wrapping   | HPKE base mode (RFC 9180) with X25519, HKDF-SHA-256, AES-256-GCM |

## Identifiers

Code: `ids.js`.

| Id           | Form                                                                     |
| ------------ | ------------------------------------------------------------------------ |
| Device       | Hash of the algorithm number and the public signature key, 64 hex digits |
| Account      | Hash of the body of the genesis                                          |
| Event        | Hash of the body of the event                                            |
| Conversation | Both account ids, the smaller first, joined by `_`                       |
| Others       | 16 random bytes as base64url                                             |

## Device descriptor

`{ v, deviceId, sign, enc, name, kind, sig }`: both public keys, a name of up to 32
characters and a kind (`desktop`, `mobile`, `tablet`, `server`), signed by the device. The
name is only the browser and its system, such as `Firefox on Linux`, since every reader of the
account list sees it; the person's own label of a device stays in the personal collection
`device-labels`.

## Account list

Code: `account-list.js`, `account-keys.js`, `account-seeds.js`.

An account is a list of signed events of up to 8 KiB, each naming the one before it. The
**genesis** `{ v, action, issuer, device, recovery, key, sig }` is signed by the first
device, a full one, which becomes the managing device; the hash of the genesis is the
account id. A later event `{ v, userId, prev, action, issuer, ..., sig }` names the id of
the event before it in `prev` and is signed by the managing device, except `recover`.

| Action     | Fields                                                    | Effect                                                                 |
| ---------- | --------------------------------------------------------- | ---------------------------------------------------------------------- |
| `add`      | descriptor, its proof, a seal of the account key if full  | Adds a device; an id once in the list is never added again             |
| `remove`   | device, a new account key if the device was full          | Removes a device for good                                              |
| `admin`    | device, its proof                                         | Makes another present full device the managing one                     |
| `recovery` | public keys of a new recovery code, a new account key     | Replaces the recovery code                                             |
| `recover`  | descriptor, its proof, devices to keep, new code, new key | Signed with the recovery code: a new managing device, the rest removed |

- The managing device cannot be removed. An account has at most 32 present devices.
- The node gives each event the period it arrived in. A full device signs for its
  account in the periods from its `add` up to its `remove`; an entry it signed in
  another period is refused.
- An account key has a number that grows with each new key and a seal of its seed for
  each present full device. Each key also seals the seed before it, so a device that
  opens one key opens all older ones.

## Sign-in

Code: `auth.js`, `application/domain/auth.js`.

1. The node sends a challenge: id, nonce, its role, the hash of the origin as
   `audience`, and a life of at most 30 s.
2. The device signs the challenge together with the account, the device, its
   descriptor and a value exported from the Metacom session of this connection.
   An account that the node does not hold sends its founding events, the genesis
   first and at most 64.
3. The node checks signature, audience and session, and finds the device in the
   account list. An unknown account and a device never on the list both get
   `auth/unknown-user`. The device tries once more with a fresh challenge and
   its founding events. A device removed from the list gets `auth/revoked`,
   a descriptor that differs from the list `auth/descriptor`.
   The challenge is used once. The principal names
   account, device, its kind and whether it is the managing device; it belongs to
   this connection and ends with it.

Founding events wait in the session until the account is admitted on the node,
which then keeps them as the start of its list.

The exported value binds the answer to the connection, so a machine in the middle cannot
pass it on. Peers of a direct link authenticate each other by their Metacom sessions and
check the account list of the account that the other one claims.

The browser keeps the key of a node after the first connection. Another key is refused
until a person accepts it: `node-trust.js`.

## Keys of a scope

Code: `list-keys.js`, `list-key-chain.js`, `account-keys.js`, `chat-entry.js`,
`personal-list.js`.

- Sealed are the entries of `chat:closed:<id>` and `direct:<conversation>`, except `keys`
  and `members`, and the records of `personal:<userId>`. An entry is sealed with
  AES-256-GCM under a key and nonce that HKDF derives from the key of its scope, a random
  salt and the hash of its header; the hash is also the associated data.
- A chat key is 32 random bytes. A sealed entry names its `commit`, a hash
  of the scope and key, in `key`. The members of a direct chat are its two
  accounts.
- A `keys` entry `{ commit, envelopes, broken }` gives a key to at most 1,000 member
  accounts: one envelope `[userId, number, enc, ct]` for each, sorted by account. The
  envelope is HPKE to the public account key of that number, with scope, account, number
  and commit bound to it. A device opens the envelope of its account with that account
  key. Each account key opens the ones before it, so every full device of the account
  opens every key its account got. A storage device has no account key and opens nothing.
- The node takes a `keys` entry only with one envelope for each member account at the
  newest number it knows, and none while the number of a member changes (`keys/members`).
- In a closed group only the newest key is current. A `members` entry or a
  new account key makes it stale. A sealed entry must name the last key
  before it, with no intervening roster change (`entry/key`). The node
  refuses a second fresh key unless it replaces a broken one (`keys/fresh`).
- In a [direct chat](../chat/two-nodes.md#what-people-see) several keys can
  be current for the same pair of account key numbers. The node accepts a
  sealed entry under any of them that is unbroken. Devices seal with the
  smallest current unbroken `commit` in ASCII order. They open each entry
  by the commit it names, fetching missing keys with `chats/find`. This
  also works when both people write their first keys at once.
- `chats/keys` gives the preferred key and the members' account key numbers.
  A device checks the envelopes against the roster. If it needs a new key,
  it sends the `keys` entry before the first entry sealed with it. When its
  envelope fails to open, it can name another account's failed commit in
  `broken` once an hour per reporting account in the chat. Removing a full
  device, recovery and a new recovery code all rotate the account key.
- A newcomer of a closed chat gets no key made before it joined, so it reads from there. A
  device keeps the keys of each chat with their positions, encrypted at rest.
- The personal key of a number is derived by HKDF from the seed of the account key of that
  number and the account id. Names of records are a MAC under a key derived from the seed
  of number 0. A personal entry names its `number`: the node takes only the newest number
  of the account (`entry/key`), and a device refuses a number it does not know yet.

## Personal data

Code: `personal-registry.js`, `personal-list.js`, `personal-sync.js`, `personal-merge.js`.

Contacts, settings, drafts, pins, bookmarks, playlists and recordings are records of the
entry list `personal:<userId>`. `personal-registry.js` lists the collections and says which
go to all devices and which stay on one. A record is sealed with the personal key of the
account's number, named by a MAC of its name, signed by a full device and kept by the node
as its living entry ([server API](../../api/server.md#personal-the-list-of-the-account)). A
new device reads the index of living names, checks it against the newest checkpoint, and
reads only the living entries.

A record with a file, such as the profile photo or a recording, names it by a file item with
its own random key. The file is staged under the operation of the `set` before the entry,
which names it in `blobs` and `parts`. A later `set` of the record copies the file on the
node from the living entry by its address, with no bytes and the same key. A replaced or
removed entry gives up its files when it is erased; the bytes stay while another entry, such
as a shared copy, names them.

## Conversations

Code: `conversation-record.js`.

The [two-node protocol](../chat/two-nodes.md) uses version 3. A full
device signs a canonical `request` naming both accounts and their homes.
Each home binds the origin, node key fingerprint and store replica. An
`accept` reverses the accounts and names the SHA-256 digest of the signed
request. Each signer must be full at its signed account head and still
present at acceptance. Later removal of either device leaves the pair valid.
On one node an existing pair can be admitted again. If a signer has left,
present devices can renew the pair for the same conversation.

Between nodes the requester also signs a conditional `accept` with the
original order of accounts. It takes effect only with the contact's matching
answer. Each device proves its account list to the other node before
introducing its text. The invitation carries a random 32-byte token. The
issuing node stores its hash. For a first or repeat invitation the opener
signs a [request nonce](../chat/two-nodes.md#invitation) derived solely
from this hash. The issuer's node checks the nonce before spending the
token. The worker discards the token after delivery or expiry.

A guest verifies the destination's key during the handshake and checks its
signed description against the challenge before sending account events.
The signed response binds the conversation, peer, replica and latest account
head to the session. It omits the events. Remaining full devices send new
events to each contact's node without signing in, resuming at the last
confirmed position for that home.

A signed `block`, `unblock` or `remove` names the request digest and previous
policy revision, initially zero. A removed conversation keeps its history.
Removal stays local. Either person can [invite again](../chat/two-nodes.md#when-the-right-ends).
Only the issuer's removal makes a link too old for this pair.
A block must be lifted before removal or restoration.

Own devices write no `keys` entry in the direct chat with a blocked contact, also when the
account key of the contact changes. A new device of the contact still opens the keys written
before the block, as they are sealed to its account key. Own devices seal nothing into that
chat either: `send` refuses with `chat/blocked`, and items that already wait in the outbox
stay there, shown as waiting with `chat/blocked`, also one sent before and not confirmed; if
the node already holds it, sending it again after the block gives the stored entry. A device
checks the block where it gives a key, where it seals an entry and before it sends any item
of that chat. While it still reads the block record of the contact, `send` takes the item
and it waits with `keys/none`; only a known block is refused. After the block ends, the next message makes or completes the key, as for
any contact whose devices changed, and the waiting items go. Groups of both are not affected:
a group key leaves no member out. All own devices follow the block in the personal list; a
device that has not learned of it yet may still write one key. The devices of the contact
are refused on direct links until the block ends.

## Files

Code: `file-manifest.js`, `file-chunks.js`, `file-details.js`, `file-service.js`,
`file-sources.js`, `node-blobs.js`.

- A file is cut into chunks of 1 MiB, more for files over 16 GiB, at most 16,384 chunks and
  256 GiB. The manifest is `{ v: 3, length, chunkSize, chunks }`: each chunk is its stored
  digest and the hash of its plaintext, and nothing else.
- A file of a closed chat, a direct chat or the personal scope gets a random key of its own
  when it is first sealed. The key is in the file item of the entry,
  `{ blob, key, details, name, mime, size, ... }`, as `b64u`, and names no chat key. A chunk
  is sealed with a key derived from the file key, its index, its length and its plaintext
  hash, so a changed source never repeats a nonce. The manifest and the details are sealed
  with the file key and a nonce derived from their text.
- Files of open and ordinary chats are not sealed: a chunk is its bytes and the manifest its
  canonical text, so the same file has one address everywhere and is stored once on the
  node. `key` is then `''`. Moving a file between a sealed and an open scope seals or opens
  it again and uploads it.
- The details (name, type, duration, description, poster, chapters, cues) are a blob of
  their own of up to 128 KiB, sealed with the file key or clear. `details` is its digest or
  `''`. The header `blobs` name every `blob` and non-empty `details`.
- A chunk is named by the SHA-256 of what is stored, so anyone can check it; for a sealed file
  nobody learns the hash of the content.
- The device takes the key of a file only from the verified entry that names it, by chat,
  operation and blob, or from its own item not stored yet. A manifest opens only with that
  key, also when the file is cached: an entry of another chat that names the same blob with
  another key gets `file/no-key`.
- Every blob goes up with `blob/transfer` under the chat and the opId of its entry, chunks
  first and the manifest last. `stage` gives `{ blobs, parts }`, `parts` counting the
  distinct digests under the operation. The node answers `duplicate` for bytes it has. A
  forward between two sealed or two open scopes names the same `blob`, `key` and `details`
  and copies the references with `blob/copy` in pages of 512, with no bytes; a source the
  node refuses gives `files/unavailable`.
- A chunk is given by the node, an own device, a member or a viewer only for a chat and an
  entry the asking account may read, or for a link token, never for a bare hash. In a closed
  group the files of an entry written before the account joined are refused, also when a
  later entry names the same file.
- A reader asks its cache, then the viewers or devices, then the node. At the start, after
  seeking and with a short buffer the node goes first. Requests under way are shared by
  digest; a caller of another entry shares only the bytes, never a refusal.
- On a device a file is cached once by its blob, with one use per chat. A use goes when the
  chat is cleared or its last entry with the file is erased, and the cached copy goes with
  its last use or by the size limit, evicted by last use. The cache counts the bytes that
  arrived and were checked. It keeps a file only when its manifest has the size the message
  declares (`file/size`) and the file fits the limit; a larger file is streamed, each chunk
  checked as it arrives. Files that wait to be sent are kept until their message is stored
  or cancelled. Nothing a device removes is removed from the node.

### Watching a file

Code: `file-links.js`, `file-watch.js`, `file-viewer.js`, `file-swarm.js`,
`file-swarm-link.js`, `file-service.js`, `watch.js`, `watch-library.js`.

- A file is watched at `/watch.html#<blob>.<token>.<key>.<details>`, a link to an entry of
  the own personal list, or at `/watch.html?chat=&message=&blob=&details=` for an entry of an
  open chat. `token` is 32 random bytes; the node keeps only `b64u(sha256(token))` from
  `files/link` and the page sends only the token. The key stays after `#`.
- The page opens manifest and details with the key of its address. The worker serves
  `/watch-files/<blob>` and `/watch-files/<blob>/<id>` only to a window at `/watch.html`
  whose address names that blob. The worker reads the local copy first.
  It asks the node by token (`files/linked`, also for a guest on a public
  node) or entry. A busy node answers `blob/busy` at once. For a range the
  worker asks the page for `stat` and then `read` by chunk index over a port.
  A cached body of an open chat can answer the range directly.
- At `/watch-files/<blob>?copy` the same window can list saved addresses
  with GET, keep missing blobs with POST and remove the copy with DELETE.
  For a sealed file the page supplies a non-extractable, encrypt-only
  handle specific to the manifest. The worker reproduces its stored bytes
  and checks the address before using the chunk list. The handle cannot
  open the video or its details. The worker checks the details against
  the address in the link and each stored chunk against its digest and
  length, including the tag. The file cache pins the original blobs per
  link or entry in the account or guest partition until removal.
- The page asks its viewers first while the buffer after the play position, less the time a
  node fetch takes, allows; at the start, after seeking and with a short buffer the node goes
  first. A chunk one viewer takes from the node is awaited by the others. An error of the
  node asks the viewers that hold the chunk before it is given. Callers of one chunk share
  one request, and it stops when the last one leaves.
- Viewers join a room named by the blob with `video/announce`, by token or entry; the node
  puts at most 12 viewers and 2 sources in a group and lists only that group. Every chunk is
  checked against the manifest, and a viewer that gives a false one, or does not answer
  three times, is dropped. A viewer saving data takes chunks and gives none; one that may
  connect only through a relay takes chunks from the node.
- Watch Later, playlists and history keep `{ vid, href, name, duration? }`
  in the sealed personal list. The optional duration is a positive finite
  number of seconds. As rows come into view the tab loads up to four
  posters at a time, skipping rows removed before their turn. It asks
  `protectedfiles/details` for the details alone, checks their digest and
  opens them with the key from `href`. The key stays in the tab. The play
  icon remains until a picture decodes successfully.

## Pairing

Code: `pairing.js`, `pairing-session.js`, `pairing-keys.js`, `pairing-invitation.js`,
`pairing-forward.js`, `pairing-service.js`, `application/domain/pairing.js`.

| Method      | What the managing device shows          | How the devices authenticate each other              |
| ----------- | --------------------------------------- | ---------------------------------------------------- |
| QR code     | Code with a secret of 128 bits          | The secret goes into the key derivation              |
| Link        | The same secret after `#`               | The same. Browsers do not send this part to a server |
| Short code  | Eight digits that only find the session | People compare eight other digits on both screens    |
| Fingerprint | The fingerprint of the device           | People compare it                                    |

1. The invitation names the account, the managing device, the head of its list, the origin
   and the proposed kind of the new device, `full` or `storage`. It is valid for 5 minutes
   by default, at most 30, and for one use. Messages have version 2.
2. Both sides exchange descriptors, one-time X25519 keys and nonces. With a short code the
   joining device first commits to its values, so nobody in the middle can search for equal
   digits.
3. Both derive keys from the shared secret and the hash of the whole exchange, which holds
   both descriptors in full, and prove with a MAC and a signature that they saw the same.
   The eight digits come from this hash; with a QR code or a link the secret also goes into
   the keys and the MACs. So what people compare, or the secret they carry, covers the same
   descriptors on both sides. Later messages are encrypted with these keys.
4. The managing device shows name, kind and fingerprint of the other one and the kind it
   will get. A change of the kind starts both approvals again. A person approves there,
   and another approves on the joining device.
5. The joining device signs a `pop` for `add` over the hash of its descriptor with the
   agreed kind. The managing device appends `add` with that descriptor and pop to the list
   on the node; a full device also gets the current account key sealed to its encryption
   key. When the node holds a newer head, the managing device reads the list and sends
   the event again, at most three times.
6. The managing device sends only `{ admission, user, eventId, head, seq }`: the agreed
   admission, the account, the id of the `add` and the head of the list with its position
   after it. The joining device reads that list from the node while signed in as its own
   account. The node gives a list to a present device of it (`account/read`), and nothing
   else of the account. The device replays the list from the genesis and checks the account
   of the invitation, its own descriptor byte for byte with the agreed kind
   (`pairing/descriptor`, `pairing/terms`), that the managing device of the pairing issued
   its `add` (`pairing/event`) and that the list holds `head` at `seq` (`pairing/head`).

The node only passes messages of up to 16 KiB between the two, at most 64 in a session. A
device of the account that is not the managing one forwards the first message to the
managing device through the mesh, sealed to its encryption key.

Before its approval leaves, the joining device notes in its journal the account, the
managing device and the agreed kind, and later the place it received. A joining device that
misses the last message, sees the pairing close or expire after both approvals, or starts
again, reads the list of that account from the node and makes the same checks, with the
place only when it received one. It does so until a day after the invitation expires. Either side can cancel
before the admission. If the joining device has its own account, the person chooses
`merge`, which brings its personal data as new records, or `replace`, which leaves that
data unused on the device. The data staged for `merge` is kept while the journal holds the
pairing or the merge is running.

## Recovery

Code: `recovery.js`, `recovery-keys.js`, `account-recovery.js`.

- A recovery code holds 32 random bytes in base32 with a checksum and the label `XXII-RC1`. Keys for
  signing and encryption are derived from it, and the `recovery` event of the list holds their
  public part. The genesis holds the keys of a code that nobody keeps, so an account can recover
  after its first `recovery` event; a device exports no backup before it.
- The list comes from the node: `account/challenge` gives a challenge for the origin, and
  `account/recover-read` gives the list to a request signed with the current code over the
  account, that challenge and the hash of the origin. A wrong code, a replaced one and an
  unknown account get the same `account/denied`, and attempts are limited per
  [address](../../api/server.md#limits-by-address). Only
  without the node the list comes from a backup `{ v: 2, texts, periods }` that a device of the
  account exported.
- The person sees the devices with name and kind and chooses which stay; none is chosen in
  advance. The code opens the newest account key, and with it every earlier one, since each key
  holds the seed of the one before.
- `recover` is signed with the code. It names the new device with its pop, the devices that stay,
  and a new code, and seals a new account key to the full devices that stay and the new one. The
  others are removed and the new device becomes the managing device. An event built on an older
  list than the node's fails with `entry/prior`. A second try that finds the device present in
  the list it reads takes that list and sends nothing.

## Password

Code: `session-rules.js`, `worker-session.js`.

A password of at least 8 characters gives, with PBKDF2-HMAC-SHA-256 and 600 000 iterations, the key that unlocks the private keys in the storage of the browser. After five wrong attempts each next one has to wait longer. While the application is locked it can receive encrypted data and cannot read,
sign or call. It locks on request, after the chosen idle time, after sleep and on a restart.
