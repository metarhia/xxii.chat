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
 Person ── browser (PWA) ──── WSS ──── node (Impress) ──── HTTPS/WSS ── parent node
              │                          │
              │                          └── STUN/TURN (metaice, UDP+TCP)
              └── WebRTC ── other browsers (mesh, calls, video swarms)
```

A **node** is one Node.js process. It serves the app, relays signaling, keeps
hosted channels, and optionally ciphertext. A **browser installation** is a
full peer: it has its own database, keys and copies of data.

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
- `application/db/globalstorage/start.js` runs on every thread and returns at
  once unless `application.worker.owner` is true. The owner opens the root,
  registers the `globalstorage` unit, sets the node identity key, creates the
  `!general` chat, connects to the parent and starts the retention sweep.
- `stop.js` closes in order: retention, parent, service (with `grace`),
  storage.
- Domain modules keep their state in memory. A restart ends presence,
  pairings and calls on the server; clients announce themselves again and
  restore their call.

## Browser contexts

```text
 tab ─┐                          ┌─ dedicated worker: OPFS file I/O
 tab ─┼─ MessagePort (Metacom) ── Service Worker ── one WebSocket ── node
 tab ─┘                          │  owns Storage, keys, uplink, releases
  │                              └─ IndexedDB: derived indexes only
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

| Class     | Example                                            | Who can read                                   | Where it goes                                    |
| --------- | -------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------ |
| Hosted    | channel messages, files                            | everyone admitted to the channel, and the node | node, selecting installations, authorized peers  |
| Protected | direct, personal, files                            | devices that hold the scope key                | own and contact devices; node only as ciphertext |
| Local     | recordings, drafts cache, settings of this browser | this installation                              | nowhere                                          |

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

### Send a message in a channel

1. `domain.js` calls `chat/assign` on the worker.
2. The worker signs the authorship, writes the record, answers the tab, and
   tells all tabs `chat/view`.
3. The sync session pushes the change to the node with `importPage`. The node
   checks the grant, stores it, and other subscribers pull it.
4. With no node, authorized peers get it over `hostedpeer/pull`.

### Send a direct message

1. The worker turns the text into a protected operation: signed by the
   device, encrypted with the scope's key for the current epoch.
2. It goes out by any available way: a mesh link (`sync/deliver`), or
   `protected/push` on a node that keeps ciphertext. Otherwise it waits in
   the outbox.
3. The receiving device verifies membership, signature and scope, decrypts,
   stores, and answers with a receipt.

The worker reads the outbox in insertion order. Each batch takes the first
32 operations ready for the selected relay, skipping those in backoff.
Retrying an operation keeps its place across restarts. A direct receipt
does not cancel a pending upload to the node.

The log tracks a separate cursor for each source. Positions received beyond
a gap wait in a set. Once a record or a snapshot fills the gap, the cursor
advances through the consecutive positions already processed.

### Call

1. `call/start` or `call/join` on the node returns the state and participants.
2. Tabs exchange WebRTC signaling with `call/signal` and connect to each
   other directly; media never passes the node except through TURN.
3. State changes (`call/update`, `call/host`) are published as `call/state`.
4. On a server restart the tabs resume with the same call id and token.

### Update

1. The server start changes the release id when any shell file changed.
2. The worker downloads all files, checks each hash, then switches.
3. Idle tabs reload; busy tabs wait for the person.

## Key decisions

| Decision                                                               | Page                                            |
| ---------------------------------------------------------------------- | ----------------------------------------------- |
| One storage owner per side, with a lease and generations               | [002](../../specs/adr/002-storage-ownership.md) |
| Revision graphs, snapshots and CRDT fields side by side                | [003](../../specs/adr/003-records.md)           |
| Grants name the rights to read, write and delete                       | [005](../../specs/adr/005-authorization.md)     |
| Metacom protects connections, GlobalStorage seals what it synchronizes | [006](../../specs/adr/006-transport.md)         |
| Password lock for local keys                                           | [007](../../specs/adr/007-keys.md)              |
| Direct connections for calls of up to 8 people                         | [011](../../specs/adr/011-calls.md)             |

All of them: [decisions](../../specs/adr/README.md).

## Known weak points

- `domain.js` (7 070 lines) is the centre of the interface and knows too much.
- The server keeps all live state in one thread: it does not scale out, and a
  crash of that thread ends presence and signaling for everyone for a moment.
- Two schema descriptions exist: `application/schemas` and
  `static/storage-schema.js`. Only the second drives storage.

See [docs/project/defects.md](../project/defects.md).
