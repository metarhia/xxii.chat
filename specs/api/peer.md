# Peer API

Browsers use three kinds of WebRTC links.

| Link       | Between                                                 | Who runs it                          | Protection                                                          |
| ---------- | ------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| Mesh link  | own devices, people of an accepted direct chat or group | the tab holding the lock `xxii:mesh` | endpoint session with device keys and a scope; every unit is sealed |
| Call link  | participants of a call                                  | the tab in the call                  | DTLS; membership checked by the node                                |
| Swarm link | viewers of one file                                     | the tab that watches                 | DTLS; the node checks access to the file                            |

A mesh link has one scope, and one link joins a pair of devices:
`account:<userId>` for own devices, the scope of a direct chat or of a group.
A device links only with devices that share a scope with it, found through
`presence/list` or a guest knock, and for direct chats and groups only
when the person has accepted them. A stranger is never linked. A scope the
node did not list is asked again when a signal for it arrives, otherwise
every 15 s. While both are online, a device keeps links for these reasons
(`mesh-rules.js`):

| Reason      | Devices                                                                                      | At most                    |
| ----------- | -------------------------------------------------------------------------------------------- | -------------------------- |
| own account | the nearest own devices                                                                      | 6                          |
| direct      | direct chats open on the screen, then the most recently active, then the other accepted ones | 8 accounts, 2 devices each |
| group       | the group open on the screen, one device of each member                                      | 4                          |
| on demand   | scopes the worker asks for (`peerchat/reach`), for 60 s                                      | 4                          |

That makes 30 links at most. When two reasons join one pair, the link takes
the first of them in this order. Members of the open group that are linked
for another reason count among its four. When the reason of a link ends
while another reason holds the pair, the link stays and takes that reason.
The nearest devices are those with the smallest XOR distance of device ids,
the same from both sides; among them, devices already linked come first.

Signals go through the node: `signal/send({ scope, to, data })`, and the
node checks that both accounts share the scope. The device with the higher
id offers; the other asks for an offer with a `knock` frame. A device that
does not take the scope answers with a `refuse` frame and a code:
`mesh/scope` for an account outside the scope or a chat it has not
accepted, `mesh/limit` when its links for that reason are full. The asking
device asks again after 30 s for `mesh/limit`, otherwise after 30 s
doubling up to 10 min, or sooner when the person accepts or leaves a chat.
When a chat is no longer accepted, its links close at once, unless another
reason holds the pair. A link that drops is opened again through the node.

For a [direct chat on two nodes](../features/chat/two-nodes.md) the
worker signs in to the contact's node for this conversation. It keeps
up to four connections to one origin and sixteen in all, closing idle
ones first. Signaling and calls share an ordered queue separate from
uploads. A refused method leaves the session usable. Loss of the
connection, failed sign-in, a key mismatch or `guest/unavailable`
closes it and delays the next attempt.

The guest sends `signal/send` with the direct scope, the contact's account
as `to` and `{ protocol: 'xxii:mesh', kind: 'knock' }` as `data`. Up to
two announced full devices get the knock. If none can receive it the
node returns `signal/offline`. The higher device id offers, so a lower
device replies with a knock. Replies name device ids. The node binds
each route to the two connections, their sessions, scope, device ids
and the offer's RTC generation. A refusal, replacement of an announced
device, disconnect or loss of access ends the route. Guests never appear
in presence lists. **Retry** sends a fresh knock for an unlisted contact.
Once linked, devices use the usual peer units.

In the endpoint session each side shows a credential
`{ v: 2, descriptor, userId, seq, head, scope }` (`device-credential.js`). The
signature of the session covers it together with the audience, both nonces
and the DTLS fingerprints, so it holds only for this session and this
scope. The other side requires the scope of its own link, gets the account
list of `userId` from the worker (`accounts.state`), at least at `seq`, and
accepts only a full device that the list holds. An account that the device
can not check, with no node and not known, is refused.

The scope says why a link opens and which limit it counts in. It does not
limit what passes: the giving and the receiving worker decide for each
chat, as for any linked device (`mayRead`). Both accounts of a direct chat
may read it, and a member of a group as the roster on this device shows
it. So a link of a direct chat also carries a group both people are in,
and nothing of a group the other has left. Pairing goes only over links
between devices of one account.

Links use the ICE settings of Settings > Network, so Force relay holds for
them, and with Force relay but no TURN server no link opens. Without a
relay a link shows each side the IP address of the other.

While the node is away, no link opens and none closes for idleness. With
the node, a link that no reason keeps closes after 60 s without use. A
failed link is tried again after 30 s, doubling up to 10 min.

## Units on a mesh link

Both devices register these methods before opening the link. Either device
can call the other. Every call must be sealed in the verified session of
the calling device.

| Unit and method                                  | Purpose                                              | Check                                       |
| ------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------- |
| `sync/deliver`                                   | Frames of `chat-peers.js` for entries and receipts   | Rights of each chat                         |
| `pairing/deliver`                                | Encrypted pairing messages                           | Devices of one account                      |
| `peerfiles/have`                                 | Ask which ciphertext ids are available               | Chat, entry and manifest digest             |
| `peertransfer/open`                              | Get a grant for one blob of the entry                | Rights of the entry and digest of the bytes |
| `peertransfer/manifest`, `readRanges`, `release` | Describe the binary, stream ranges or give up access | Grant on this link and worker               |

The caller supplies a protected readable's `streamId` to `readRanges`.
Metacom assigns the id and seals the stream with the call. The host and
client can fetch ranges at the same time. Each transfer has a 20 s limit.
Cancelling one leaves other transfers running. Closing the link ends its
calls and releases its grants.

The receiving worker checks every record again. A link gives no trust in the
content.

### Frames of `sync`

| Frame    | Content                                                                                    |
| -------- | ------------------------------------------------------------------------------------------ |
| `hello`  | Sent when a link starts so the other side gives its whole offer again                      |
| `direct` | One signed `entry` and its `keys` for a direct chat                                        |
| `ack`    | `ops`, an array of 1 to 64 operation ids kept by the receiving device                      |
| `offer`  | `round`, `items` of `{ entry, keys }`, and `last: true` on the frame that closes the round |

As soon as a direct entry is sealed, the worker sends it to linked devices
of the contact and of its own account. It waits for neither `hello` nor the
next offer. The pair fits in 384 KiB. The same signed entry goes to the
node in parallel, even when the link answers.

If the author cancels the item or the node refuses it, the author sends
`{ t: 'direct', cancel: opId }` on the same links. This removes only an
unconfirmed entry received from that device. It has no answer.

After checking and keeping a direct entry from either frame, the receiver
answers with `ack` for the operations it holds, including a matching key
and exact copies already stored from the node. It omits refused entries.
An answer is at most 2048 characters. The link accepts up to 120 frames
per minute. Only the contact's device can acknowledge delivery, once per
operation among the last 256 sent to it on this link. Unknown ids cause
no storage lookups. A receipt survives a restart and leaves the node
append and its retries alone.

A device gives only its own entries that the node has not confirmed: the
items of its outbox that are sealed and signed, also without the node, and
neither stored nor refused. It gives them directly to the linked devices of
its account and of the chat's participants: both accounts of a direct chat,
and the accounts in the roster of an ordinary or closed chat as the device
verified it (`mayRead` of `mesh-rules.js`). Open chats and comments go to
its own devices only. A linked device counts when its account lists it now,
with its kind, and the account is not blocked.
Entries of others, confirmed entries, `members` entries, states, heads and
personal records never go between devices: what the node has comes from
the node. `entry` is the signed text; `keys` is the own waiting `keys`
entry that gives the key `entry` names, or `null`. A `keys` entry goes only
that way. The files of an entry are sealed on the device before it, also
without the node, so an entry with files is offered offline too.

An offer holds everything the device gives that device now, oldest first:
at most 64 entries of one chat and 256 entries or 4 MiB in all, in frames
of up to 384 KiB of texts. A chat's entries stop at the first one that
does not fit, so a later entry never comes before an earlier one. A device offers once the other side said
`hello` or sent its first offer, and 2 s after its own items, a roster or
the blocks changed, when the offer differs from the last one. A link that
starts again gets the whole offer. A direct chat or an ordinary or closed
chat with own entries waiting while the node is away, that no linked device
of another account may read, asks the mesh for links
(`peerchat/reach { scope }`): once a minute for each chat and for at most 8
chats at a time. A device that its account no longer lists, or of a
blocked account, is left out on the receiving side and what it offered
goes; the mesh keeps the link.

The receiving device takes an entry only from the device that signed it
and checks it like an entry of the node: the signature and the rights of
the device in its account now, the author and this account in the chat,
and the author's role in a group: readers only leave, owners and admins
name it. A `keys` entry that comes with an entry is checked the same way
and must give the key that entry names, otherwise both are dropped. The
device learns its key from the accompanying `keys` entry. It shows each
new entry at once with `status: 'unconfirmed'`, without content if it
still lacks the key. The node's copy with the same opId confirms it in
place. A full offer replaces earlier offers for other chats. Direct
entries stay even if the author has already heard from the node and
stopped offering them. Both paths share the same limits per chat and
device. Refusing a device clears its offers. Unconfirmed entries expire
after 7 days. The receiving device never sends them to the node.

A device gives a file it holds to a linked device that may read the chat
and asks for it by the entry that names it (`peerfiles`, `peertransfer`),
never for a bare digest. It gives the manifest and the chunks of that file
only, and only when the entry names it. In a closed group it gives the files
of an entry to another account only when the entry was written at or after
that account's `since` (`file-rights.js`), also when a later entry names the
same file. A file of an own entry the node has not stored yet goes by the
rule of the offer above.

Limits: frames up to 512 KiB, 30 linked devices, 120 frames a minute from
each.

## Call data channel

| Message    | Content                                        | Limit                                            |
| ---------- | ---------------------------------------------- | ------------------------------------------------ |
| `hint`     | Tile size, frame limit, audio only             |                                                  |
| `reaction` | One emoji of the set                           | 3 per second per sender                          |
| `relay`    | Request, accept, deny or stop forwarding media | [calls/network.md](../features/calls/network.md) |
| `ping`     | Liveness                                       |                                                  |

Messages are at most 4 KiB. Media uses fixed slots for microphone, camera,
screen and screen audio, with extra slots for relayed media
(`call.js` `LINK_SLOTS`).

## File swarm

Viewers join by link or open chat entry with `video/announce`. The room
name is the manifest digest. The node handles signaling. Viewers exchange
chunks over the ordered, reliable `xxii:file:1` data channel
(`file-swarm-link.js`).

The first message gives a full-copy flag and a bitmap of available chunks.
Later frames start with a type byte and a two-byte chunk index, high byte
first. `HAVE` and `TAKING` announce a chunk held or being fetched. `GET` and
`STOP` request and cancel a transfer. `DATA` carries bytes and `MISS` reports
a missing chunk. The receiver verifies each chunk against the manifest.
See [Watching a file](../features/accounts/protocol.md#watching-a-file)
for source selection, checks and offline copies.

## Changing a peer message

Peers may run different releases, because each installation updates alone.
Until there is a version negotiation, a change must be ignored safely by the
old side, or the peers must refuse each other with a clear state.
