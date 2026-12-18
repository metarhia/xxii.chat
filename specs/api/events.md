# Events

Events carry hints and small state. After a reconnection a client reads the
current state again, because events sent while it was away are lost.

## Server → client

| Event                    | Payload                                                                      | When                                                           |
| ------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `auth/closed`            | `{ reason: 'expired' \| 'revoked' \| 'admission' }`                          | The sign-in ended; the connection stays                        |
| `admission/changed`      | `{ userId, state }`                                                          | Request, decision, or administrator role changed               |
| `presence/changed`       | `{ scope }`                                                                  | A device of a watched scope changed                            |
| `signal/message`         | `{ scope, from, userId, data }`                                              | A frame from a device that shares the scope                    |
| `call/active`            | `{ call, chat, count, started, ended? }`                                     | A visible call started, changed or ended                       |
| `call/state`             | the call state                                                               | Any change, to participants                                    |
| `call/ring`              | `{ call, chat, from: { peer, nick } }`                                       | A direct call comes in                                         |
| `call/ringing`           | `{ call, state }`: `accepted`, `declined`, `missed`                          | The ring ended                                                 |
| `call/signal`            | `{ call, from, to, message }`                                                | Call signaling                                                 |
| `call/request`           | `{ call, endpoint, action, by }`                                             | A host asks to mute, unmute, stop camera or screen             |
| `call/admitted`          | `{ call, endpoint, state }`                                                  | Let in from the lobby                                          |
| `call/denied`            | `{ call, endpoint }`                                                         | Not let in                                                     |
| `call/removed`           | `{ call, endpoint, by }`                                                     | Removed by a host                                              |
| `call/ended`             | `{ call, by }`                                                               | The call is over                                               |
| `call/handoff`           | `{ call, chat, host, token, expires }`                                       | Another own device offers the call                             |
| `call/transferred`       | `{ call, endpoint }`                                                         | The other device took the call                                 |
| `pairing/joined`         | `{ id, method }`                                                             | Someone opened the invitation                                  |
| `pairing/message`        | `{ id, seq, text }`                                                          | Encrypted pairing step                                         |
| `pairing/closed`         | `{ id, reason }`: `expired`, `limit`, `cancelled`, `revoked`, `disconnected` | The session ended                                              |
| `chats/head`             | `{ chat, seq, hash, period, shown }`                                         | A list the connection subscribed to grew                       |
| `chats/mark`             | `{ chat, userId, seq }`                                                      | A read position moved: own, or the other side of a direct chat |
| `chats/removed`          | `{ chat }`                                                                   | The account left a group or was removed                        |
| `account/head`           | `{ userId, seq, head, number }`                                              | A followed account list changed or forked                      |
| `periods/closed`         | `{ records }`                                                                | A pass closed periods; after `subscribe`                       |
| `periods/clock`          | `{ node, held, clock, trusted, period, closed }`                             | Administrators: the clock jumped, periods wait                 |
| `periods/rollback`       | `{ record }`                                                                 | Administrators: the node went back, periods wait for `restart` |
| `protected/conversation` | `{ conversation, kind }`                                                     | `request`, `accept`, `drop`, `block`, `unblock` or `remove`    |
| `video/peers`            | `{ room, peers }`                                                            | Members of a video room changed; no peers when the place ended |
| `video/signal`           | `{ room, message }`                                                          | Signaling inside a video room                                  |

Only subscribed local sessions receive chat events. An append by a guest
can notify the local contact with `chats/head`. When a guest advances a
read mark, the contact hears `chats/mark` with the position on this node.
Guest sessions receive no chat, account or presence updates.
They receive `signal/message` on a bound route and only `call/state`,
`call/ringing`, `call/signal` and `call/ended` for their own endpoint.
The node rechecks the guest session before delivery.

## Worker → tabs

| Event                                                          | Meaning                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------- |
| `chat/progress`                                                | Direct chats complete, total and any problem loading history  |
| `chat/changed`                                                 | A list changed: positions, states (`targets`), own pending    |
| `chat/summary`                                                 | Unread, mentions and last item of chats                       |
| `direct/state`                                                 | Requests, contacts and blocks                                 |
| `direct/signal`                                                | Guest reply to the tab making the mesh link                   |
| `direct/call`                                                  | Guest event `{ name, data }` to the tab that started the call |
| `personal/changed`, `personal/state`                           | Personal records by `ids`, `stream`, `seq`; sync state        |
| `localprefs/changed`, `localprefs/invalidated`                 | Settings of this installation changed; read them again        |
| `files/changed`, `files/progress`, `files/state`               | Files of chats by `{ chat, blob }`, and the file settings     |
| `identity/state`, `identity/changed`, `identity/upstreamReady` | Account state; a new identity; signed in to the node          |
| `devices/changed`                                              | Membership or device data changed                             |
| `link/state`, `link/merge`, `link/retry`, `link/outbound`      | Device linking                                                |
| `uplink/changed`                                               | Selected node, its state or its protection changed            |
| `conflicts/changed`                                            | Versions to resolve                                           |
| `peerchat/outbound`, `peerchat/reach`, `peerfiles/request`     | Work for the tab that runs the mesh                           |
| `peertransfer/request`, `peertransfer/cancel`                  | Start or cancel a transfer in the mesh tab                    |
| `storage/unsupported`                                          | The stored data has an old format                             |
| `storage/clock`                                                | `{ code: 'ECLOCK', time }`: the device's clock is wrong       |

Messages outside Metacom:

| Channel                                   | Messages                                                     |
| ----------------------------------------- | ------------------------------------------------------------ |
| `BroadcastChannel xxii:update:v9`         | a release is installed                                       |
| `BroadcastChannel xxii:session`           | lock, activity                                               |
| `BroadcastChannel xxii:site-data-cleared` | all local data was removed                                   |
| `BroadcastChannel xxii-recording-repair`  | a recording was repaired                                     |
| `postMessage` tab → worker                | `xxii:client`, `xxii:ring`, `xxii:notify`, `xxii:session`    |
| `postMessage` worker → tab                | `xxii:open` (a notification was clicked), `xxii:watch-range` |

## Peer → peer

Mesh peers use [calls in both directions](peer.md#units-on-a-mesh-link).
Request ids for file operations stay between the worker and the mesh tab.

Viewers exchange chunk availability on the
[file data channel](peer.md#file-swarm).

On a call's data channel: `hint`, `reaction`, `ping`, `relay`.
