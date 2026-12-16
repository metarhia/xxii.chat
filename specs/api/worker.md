# Worker API

Tabs call the Service Worker over a MessagePort. Argument and result types
are in the `.d.ts` next to each module; this page says what exists and what
it is for. Every unit needs the unlocked application, except where noted.

When the app locks, the worker drops its keys and stops the account's
services, and the tabs reload into the lock screen. Locking itself is not a
Metacom unit: `session-client.js` sends `xxii:session` messages to
`worker-session.js`, which answers with a result or one of `ELOCKED`,
`session/wrong`, `session/wait` (too many attempts) and
`session/unsupported`.

## Data units

| Unit           | Methods                                                                                                                              | Purpose                                                                                     | Module                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------ |
| `chat`         | `query`, `read`, `assign`, `flush`, `clear`, `storageDetails`                                                                        | Hosted records: read, write, wait for sync, usage                                           | `worker-runtime.js`      |
| `hosted`       | `state`, `catalogue`, `select`                                                                                                       | Which channels this installation keeps                                                      | `hosted-service.js`      |
| `hosting`      | all methods are refused with `hosting/worker-required`                                                                               | Keeps tabs from changing hosting past the worker; a new channel is created by `chat/assign` | `hosted-service.js`      |
| `direct`       | `state`, `list`, `request`, `accept`, `decline`, `block`, `unblock`, `query`, `mutate`, `post`, `edit`, `remove`, `delivery`, `read` | Direct conversations                                                                        | `direct-service.js`      |
| `personal`     | `state`, `query`, `mutate`                                                                                                           | Collections shared by the account's devices                                                 | `personal-hub.js`        |
| `localprefs`   | `state`, `page`, `privatePage`, `write`, `writePrivate`                                                                              | Settings of this installation; private ones are encrypted                                   | `local-preferences.js`   |
| `conflicts`    | `list`, `describe`, `resolve`                                                                                                        | Competing versions of a record                                                              | `conflict-service.js`    |
| `reservations` | `hold`, `others`, `renew`, `release`                                                                                                 | "Being edited by" marks                                                                     | `reservation-service.js` |
| `authorship`   | `sign`, `verify`                                                                                                                     | Proof that a public record was written by a device                                          | `authorship-service.js`  |

`chat/query` takes `entity`, an optional `after` and a `limit` from 1 to 100
(default 64). Each call checks current scope and permissions and returns
`{ items, next }` in ascending external ID order. When more visible records
exist, `next` is the last returned ID. Pass it unchanged as `after` to read
strictly greater IDs. A null `next` ends the walk. This relies on
[global ID uniqueness](../adr/003-records.md). A truncated storage scan
fails with `hosting/query-incomplete`.

## File and media units

| Unit             | Methods                                                                                                                                                         | Purpose                                          | Module                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------- |
| `chatfiles`      | `upload`, `download`, `fetch`, `have`                                                                                                                           | Attachments of channels                          | `local-attachments.js` |
| `protectedfiles` | `state`, `list`, `add`, `fetch`, `cancel`, `remove`, `evict`, `collect`, `configure`, `settings`, `url`, `recordings`                                           | Encrypted files of the account or a conversation | `file-service.js`      |
| `recordingstore` | `list`, `meta`, `open`, `stage`, `reference`, `write`, `pause`, `resume`, `close`, `abort`, `poster`, `finishEdit`, `discardEdit`, `repair`, `rename`, `remove` | Local recordings                                 | `recording-store.js`   |
| `studiostore`    | `settings`, `assets`, `save`, `begin`, `append`, `finish`, `cancel`                                                                                             | Studio scenes, images, clips and music           | `studio-store.js`      |
| `videostore`     | `restore`, `install`, `details`, `get`, `put`, `openTransfer`, `receiveTransfer`                                                                                | Pieces of shared videos                          | `video-store.js`       |

Bytes travel as Metacom streams, not inside arguments. High rate writes of
recordings go through the tab's storage worker with the owner commands
`recording/write` and `binary/blob` (`storage-commands.js`).

## Account and connection units

| Unit                         | Methods                                                                                                                                                                                                                                                                                      | Purpose                                             | Module                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ---------------------------- |
| `identity`                   | `state`, `ready`, `identity`, `capabilities`, `membership`, `credential`, `sign`, `upstream`, `reset`                                                                                                                                                                                        | Public part of the account; limited signing         | `identity.js`                |
| `devices`                    | `overview`, `rename`, `permissions`, `recoveryPrepare`, `recoveryRegister`, `recoveryVerify`, `transferPropose`, `transferAccept`, `transferComplete`, `transferCancel`, `leave`, `leaveDismiss`, `retire`, `heldInspect`, `heldDiscard`, `heldReapply`, `recoveryExport`, `recoveryRestore` | Linked devices, recovery, admin transfer, held data | `device-settings-service.js` |
| `link`                       | `state`, `invite`, `join`, `acceptOffer`, `declineOffer`, `approve`, `terms`, `cancel`, `dismiss`, `resume`, `resumeJoin`, `peers`, `retryLink`, `inbound`, `mergePreview`, `mergeStatus`, `revoke`, `compact`                                                                               | Link a device, revoke it, write a checkpoint        | `pairing-service.js`         |
| `uplink`                     | `state`, `switch`, `retry`                                                                                                                                                                                                                                                                   | The selected node, change it, try again             | `selected-upstream.js`       |
| `peersignal`                 | `open`, `send`, `close`, `verify`, `openCall`, `call`, `closeCall`                                                                                                                                                                                                                           | Signaling and calls with a contact on another node  | `known-signaling.js`         |
| `peersync`                   | `devices`, `frame`                                                                                                                                                                                                                                                                           | Hand over protected frames that came over the mesh  | `worker-runtime.js`          |
| `peerfiles`                  | `replyHave`, `serveHave`, `openTransfer`                                                                                                                                                                                                                                                     | Serve ciphertext to a peer                          | `protected-file-links.js`    |
| `hostedpeerstore`            | `pull`, `push`, `openTransfer`, `fetchTransfer`, `cancelTransfer`                                                                                                                                                                                                                            | Exchange of channels with a peer                    | `hosted-peer-store.js`       |
| `peerbinary`, `peertransfer` | `manifest`, `readRanges`; `reply`                                                                                                                                                                                                                                                            | Serve and read binaries over a mesh link of a tab   | `peer-transfer.js`           |
| `cache`                      | `check`, `current`, `features`                                                                                                                                                                                                                                                               | Releases and browser abilities                      | `worker.js`                  |

The identity unit never returns private key bytes. `sign` accepts a limited
purpose and is limited to a burst per 10 seconds.

## Page requests served by the worker

| Path                      | Answer                                                   |
| ------------------------- | -------------------------------------------------------- |
| Shell files               | From the release the tab belongs to                      |
| `/recordings/<id>/<file>` | Local recording with byte ranges                         |
| Protected file address    | Decrypted bytes with ranges (`file-playback.js`)         |
| Studio asset address      | Local asset (`studio-store.js`)                          |
| Shared video address      | Pieces from storage, or from the tab that runs the swarm |

## Adding a worker method

1. Add it to the service in `application/static`, with its type in the
   `.d.ts`.
2. Check the account lease before and after every `await` that can span an
   account switch or a lock; use the `signal` you get.
3. Never trust the tab with authority: validate arguments as for a network
   call, and never return key material.
4. If old tabs could misunderstand the change, raise `WORKER_CONTRACT`.
