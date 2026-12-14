# Peer API

Browsers talk directly over WebRTC data channels, with Metacom on top. There
are three kinds of links.

| Link       | Between                                             | Who runs it                          | Protection                                              |
| ---------- | --------------------------------------------------- | ------------------------------------ | ------------------------------------------------------- |
| Mesh link  | own devices, contacts, devices that share a channel | the tab holding the lock `xxii:mesh` | endpoint session with device keys; every unit is sealed |
| Call link  | participants of a call                              | the tab in the call                  | DTLS; membership checked by the node                    |
| Swarm link | viewers of one shared video                         | the tab that watches                 | DTLS; both prove that they know the room secret         |

A mesh link: one signaling unit (`signal/send` or `signal/private`), then an
endpoint session in which each side shows a credential signed by its device
and its membership proof (`peer-session.js`). At most 16 links, reconnection
after 30 s to 10 min.

## Units on a mesh link

| Unit and method               | Purpose                                                                                                               | Check                                                                           |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `sync/deliver`                | Encrypted operations and receipts of a personal or direct scope                                                       | Scope belongs to both devices (`mesh-rules.js`), then the operation's signature |
| `pairing/deliver`             | Pairing without a server                                                                                              | Encrypted pairing messages                                                      |
| `peerfiles/have`, `replyHave` | Which encrypted chunks the other has                                                                                  | Scope permission                                                                |
| `hostedpeer/pull`, `push`     | Channel records when the node is away                                                                                 | Approval by the node (`hosting/peer`), kept while valid                         |
| `peertransfer/request`        | Read a binary of the other; the frame names `open`, `manifest`, `readRanges` or `release`, and a stream for the bytes | A grant for exactly this file                                                   |

The receiving worker checks every record again. A link gives no trust in the
content.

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

## Video swarm

| Unit and method | Purpose                                      |
| --------------- | -------------------------------------------- |
| `swarm/hello`   | Proof of the room secret bound to both peers |
| `swarm/update`  | Pieces that are available                    |

Pieces of 512 KiB are verified by hash before they are stored or played. The
room id is a hash, so the node does not learn the video's secret.

## Changing a peer message

Peers may run different releases, because each installation updates alone.
Until there is a version negotiation, a change must be ignored safely by the
old side, or the peers must refuse each other with a clear state.
