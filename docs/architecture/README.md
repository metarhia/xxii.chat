# Architecture

| Page                                         | Contents                                    |
| -------------------------------------------- | ------------------------------------------- |
| This page                                    | Processes, threads, ownership, flows        |
| [data-model.md](data-model.md)               | Scopes, entities, policies, retention       |
| [project-structure.md](project-structure.md) | Folders, layers, where to put something new |
| [repo-index.md](repo-index.md)               | Every file with its purpose                 |
| [glossary.md](glossary.md)                   | The words used in the code                  |

## Context

```text
 Person ── browser (PWA) ──── WSS ──── node (Impress)
              │                          │
              │                          └── STUN/TURN (metaice, UDP+TCP)
              └── WebRTC ── other browsers (mesh, calls, video swarms)
```

A **node** serves the app, handles signaling and keeps signed entries
and files. Each group, channel or feed belongs to one node. A direct
chat lives on the home nodes of both people and on all their devices.
If the two use the same node they share one list.

In a [two-node chat](../../specs/features/chat/two-nodes.md) the devices
carry the same signed text to both nodes. Each person reads their own
node's list. The nodes never contact each other. Online devices also
exchange messages and files directly. Devices outside the conversation
never forward them.

## Layers and libraries

| Layer        | Server                                                    | Browser                                        |
| ------------ | --------------------------------------------------------- | ---------------------------------------------- |
| Application  | `application/api`, `application/domain`                   | `domain.js`, controllers, Web Components       |
| Services     | `application/db/globalstorage`, `application/lib`         | Service Worker services in `worker-runtime.js` |
| Shared rules | `application/static/*.js` loaded with `lib.shared.load()` | the same files                                 |
| Storage      | GlobalStorage on the file system                          | GlobalStorage on OPFS with IndexedDB indexes   |
| Transport    | Metacom server inside Impress                             | Metacom client, proxy, peer and WebRTC bridge  |
| Runtime      | Impress: threads, sandbox, configuration, logs            | Browser                                        |

Protocol rules (membership, records, permissions, auth) exist once, as ES
modules in `application/static`, and run on both sides.

## Server process

```text
main thread (impress): config, logs, supervises threads
 ├─ api thread      port 8000, HTTP + WebSocket, owner: true
 │                  only this thread opens storage and holds call state
 ├─ rtc thread      port 3478, UDP + TCP, STUN/TURN
 ├─ turnTls thread  optional, TURN over TLS
 └─ 2 pool workers  background tasks, no storage
```

- `server.js` writes the release descriptor, then starts Impress.
- The API and pool workers load the application. The start hook in
  `application/db/globalstorage/start.js` checks `application.worker.owner`.
  Only the API thread opens the root. It sets the node identity, registers
  five binary transfer methods and starts retention, lists and period checks.
- Sign-in, admission, subscriptions and calls run in that thread. The
  admission guard checks guest sessions before any ordinary method rule.
- `stop.js` stops chat and period tasks and the retention sweep. It gives
  file transfers a grace period, waits for the service to finish cleanup
  and closes storage.
- Domain modules keep their state in memory. A restart clears presence, pairings
  and live calls. Devices announce themselves again.

## Browser contexts

```text
 tab ─┐                          ┌─ dedicated worker: OPFS file I/O
 tab ─┼─ MessagePort (Metacom) ── Service Worker ── WebSocket ── home node
 tab ─┘                          ├─ guest links to contacts’ nodes
  │                              └─ IndexedDB: indexes and storage lease
  └─ one tab holds the lock `xxii:mesh` and runs the WebRTC mesh
```

| Context         | Owns                                                                              | Main modules                                                          |
| --------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Service Worker  | Storage, identity keys, selected node link, release cache, notifications, streams | `worker.js`, `worker-runtime.js`, `owner-lifecycle.js`, `identity.js` |
| I/O worker      | Synchronous OPFS handles, under the owner's lease                                 | `storage-io-worker.js`, `storage-owner.js`                            |
| Every tab       | Interface, capture, its own calls and recordings                                  | `application.js`, `domain.js`, `stage.js`                             |
| Mesh leader tab | WebRTC links of the installation                                                  | `mesh.js`, `mesh-mirror.js`                                           |
| Media workers   | Clock, mirroring, remux, waveform                                                 | `clock-worker.js`, `mirror-worker.js`, `recording-*-worker.js`        |

Why this way: a Service Worker cannot use WebRTC or synchronous OPFS
handles, and tabs come and go. So the worker owns the data, a helper does
fast file work, and one tab lends its WebRTC. Decision:
[002](../../specs/adr/002-storage-ownership.md).

## Data classes

| Class     | Example                                                     | Who can read                                                  | Where it goes                                       |
| --------- | ----------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------- |
| Open      | open chats and feeds                                        | served accounts and, on public nodes, other signed-in readers | node and readers' devices                           |
| Ordinary  | groups with a roster                                        | members and the node                                          | node and members' devices                           |
| Protected | closed groups, direct chats, personal data and sealed files | devices that hold the scope key                               | authorized devices and encrypted copies on the node |
| Local     | local recordings, file cache, device settings               | this installation                                             | nowhere                                             |

More: [data-model.md](data-model.md).

## Main flows

### Start

1. The tab loads the shell from the release cache, `bootstrap.js` registers
   the worker and checks the worker contract.
2. The worker acquires the storage lease, opens Storage and identity.
   With a password set, the app stays locked until it is entered.
3. The tab connects to the worker by port; the worker connects to the node
   with an endpoint session (`session: 'required'`, the pinned node key).
4. The worker signs in: challenge, signed response bound to that session.
5. The tab reads chats from the worker; the worker synchronizes in the
   background.

### Add a contact

A full device shares a single-use invitation with its account id, home
address, key fingerprint, storage id and expiry. The other device checks
the invitation and signs a request bound to its hash. The issuer signs
a matching acceptance. The devices bring account events and texts to the
other node. The sender's worker checks that node's identity and opens a
guest session for this conversation. A block stops delivery. Removal
stays local and keeps history. Only the issuer's removal invalidates an
earlier invitation for this pair. A fresh link reopens the same chat
on acceptance even if the nodes disagree about the last request.

### Send a message

1. The tab calls `chat/send`. The worker saves a pending item in
   `chat-outbox`, prepares the files, seals private content and signs
   the entry.
2. In a direct chat it offers the entry and any waiting key to connected
   devices of both accounts. In parallel it submits the entry to its own node and, when
   needed, as a guest to the contact's node. Each node checks the author,
   membership, files and signature and assigns a local position.
3. A receiving full device verifies the entry, acknowledges it and can
   submit it unchanged to its own node. A direct receipt confirms delivery
   to the contact. The two server writes have separate confirmations.
4. On reconnect full devices check their account's entries against the
   other node with `chats/have`. They send missing keys and targets first.
   Read marks use local positions. The contact's node translates the
   newest displayed operation id to its own position.

### Load history

After sign-in the worker walks `chats/heads`. It fills every direct chat
back to the first entry, including unopened chats. It reads one page at a
time, newest first, switching between chats. Interactive work goes first.
A saved cursor lets it resume after a disconnect or unlock. Low space
pauses loading. A rewritten list raises a warning and leaves the copy
intact. Storage devices keep sealed entries. Attachment downloads follow
file settings. The chat window holds up to 500 entries in memory. This
limit does not apply to stored history.

### Call

The node handles signaling. WebRTC carries media directly or through TURN.
In a group another participant in that call can relay media. On one node
the host can restore a call after a restart.

Across nodes, the caller starts the call as a guest on the callee's
node. The callee's full devices ring. One endpoint per person can join.
Each side gets ICE servers from its own node. A disconnect of the guest
ends the call. See [call sessions](../../specs/features/calls/session.md).

### Update

1. The server start changes the release id when any shell file changed.
2. The worker downloads up to six files at a time and checks each hash.
   Each saved file restarts the 30-second timer. A stalled or failed
   download leaves the previous release active. The worker switches only
   when the whole release is ready.
3. Idle tabs reload; busy tabs wait for the person.

## Key decisions

| Decision                                                   | Page                                            |
| ---------------------------------------------------------- | ----------------------------------------------- |
| One storage owner per side, with a lease and generations   | [002](../../specs/adr/002-storage-ownership.md) |
| Revision graphs, snapshots and CRDT fields side by side    | [003](../../specs/adr/003-records.md)           |
| Grants name the rights to read, write and delete           | [005](../../specs/adr/005-authorization.md)     |
| Metacom protects connections, devices seal private entries | [006](../../specs/adr/006-transport.md)         |
| Password lock for local keys                               | [007](../../specs/adr/007-keys.md)              |
| Direct connections for calls of up to 8 people             | [011](../../specs/adr/011-calls.md)             |

All of them: [decisions](../../specs/adr/README.md).

For operational limits see [configuration](../operations/configuration.md)
and [known defects](../project/defects.md).
