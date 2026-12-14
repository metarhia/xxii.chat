# Events

Events carry hints and small state. After a reconnection a client reads the
current state again, because events sent while it was away are lost.

## Server → client

| Event                    | Payload                                                                      | When                                               |
| ------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------- |
| `auth/closed`            | `{ reason: 'expired' \| 'revoked' }`                                         | The sign-in ended; the connection stays            |
| `presence/update`        | `{ peers }`                                                                  | Anyone announced or left                           |
| `signal/message`         | `{ protocol, version, source, target, … }`                                   | Mesh signaling                                     |
| `signal/privateMessage`  | the checked frame                                                            | Private signaling                                  |
| `call/active`            | `{ call, chat, count, started, ended? }`                                     | A visible call started, changed or ended           |
| `call/state`             | the call state                                                               | Any change, to participants                        |
| `call/ring`              | `{ call, chat, from: { peer, nick } }`                                       | A direct call comes in                             |
| `call/ringing`           | `{ call, state }`: `accepted`, `declined`, `missed`                          | The ring ended                                     |
| `call/signal`            | `{ call, from, to, message }`                                                | Call signaling                                     |
| `call/request`           | `{ call, endpoint, action, by }`                                             | A host asks to mute, unmute, stop camera or screen |
| `call/admitted`          | `{ call, endpoint, state }`                                                  | Let in from the lobby                              |
| `call/denied`            | `{ call, endpoint }`                                                         | Not let in                                         |
| `call/removed`           | `{ call, endpoint, by }`                                                     | Removed by a host                                  |
| `call/ended`             | `{ call, by }`                                                               | The call is over                                   |
| `call/handoff`           | `{ call, chat, host, token, expires }`                                       | Another own device offers the call                 |
| `call/transferred`       | `{ call, endpoint }`                                                         | The other device took the call                     |
| `pairing/joined`         | `{ id, method }`                                                             | Someone opened the invitation                      |
| `pairing/message`        | `{ id, seq, text }`                                                          | Encrypted pairing step                             |
| `pairing/closed`         | `{ id, reason }`: `expired`, `limit`, `cancelled`, `revoked`, `disconnected` | The session ended                                  |
| `protected/head`         | `{ scope, head, envelopeHead, ops, envelopes }`                              | New ciphertext in a subscribed scope               |
| `protected/membership`   | `{ head, user? }`                                                            | The membership of oneself or a contact changed     |
| `protected/conversation` | `{ conversation, kind: 'request' \| 'accept' \| 'drop' }`                    | A conversation changed                             |
| `hosting/peerRevoked`    | `{ device }`                                                                 | A peer exchange is no longer allowed               |
| `globalstorage/editing`  | registrations of a record                                                    | Someone edits or reserves                          |
| `video/peers`            | `{ room, peers }`                                                            | Members of a video room changed                    |
| `video/signal`           | `{ room, message }`                                                          | Signaling inside a video room                      |

## Worker → tabs

| Event                                                          | Meaning                                                    |
| -------------------------------------------------------------- | ---------------------------------------------------------- |
| `chat/view`                                                    | Hosted records changed: added, changed, removed, or reload |
| `hosted/changed`                                               | Selected channels or the catalogue changed                 |
| `direct/changed`, `direct/state`                               | Conversation data; requests and contacts                   |
| `personal/changed`, `personal/state`                           | Personal collections; synchronization state                |
| `localprefs/changed`, `localprefs/invalidated`                 | Settings of this installation changed; read them again     |
| `files/changed`, `files/progress`, `files/state`               | Protected files                                            |
| `identity/state`, `identity/changed`, `identity/upstreamReady` | Account state; a new identity; signed in to the node       |
| `devices/changed`                                              | Membership or device data changed                          |
| `link/state`, `link/merge`, `link/retry`, `link/outbound`      | Device linking                                             |
| `uplink/changed`                                               | Selected node, its state or its protection changed         |
| `conflicts/changed`, `reservations/changed`                    | Versions to resolve; who edits                             |
| `peersignal/message`, `peersignal/callEvent`                   | Signaling on another known node                            |
| `peersync/outbound`, `peersync/denied`, `peerfiles/request`    | Work for the tab that runs the mesh                        |
| `storage/unsupported`                                          | The stored data has an old format                          |

Messages outside Metacom:

| Channel                                   | Messages                                                     |
| ----------------------------------------- | ------------------------------------------------------------ |
| `BroadcastChannel xxii:update:v8`         | a release is installed                                       |
| `BroadcastChannel xxii:session`           | lock, activity                                               |
| `BroadcastChannel xxii:files`             | a file with this checksum is stored                          |
| `BroadcastChannel xxii:site-data-cleared` | all local data was removed                                   |
| `BroadcastChannel xxii-recording-repair`  | a recording was repaired                                     |
| `postMessage` tab → worker                | `xxii:client`, `xxii:ring`, `xxii:notify`, `xxii:session`    |
| `postMessage` worker → tab                | `xxii:open` (a notification was clicked), `xxii:video-range` |

## Peer → peer

| Event               | Meaning                                   |
| ------------------- | ----------------------------------------- |
| `sync/message`      | Encrypted operations or receipts          |
| `pairing/message`   | Pairing over an existing link             |
| `peerfiles/request` | A peer asks which ciphertext is available |
| `swarm/update`      | Pieces of a shared video a viewer has     |

On a call's data channel: `hint`, `reaction`, `ping`, `relay`.
