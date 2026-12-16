# GlobalStorage

The database of the node and of every browser: typed records, files,
indexes, synchronization, history, conflicts, keys and audit, with the same
API in both places.

Full text: [reference/globalstorage/README.md](reference/globalstorage/README.md),
types: [globalstorage.d.ts](reference/globalstorage/globalstorage.d.ts). What
XXII.chat stores: [docs/architecture/data-model.md](../architecture/data-model.md).

## What XXII.chat uses

| Export                                                                  | Side    | Use                                                           | Code                                                      |
| ----------------------------------------------------------------------- | ------- | ------------------------------------------------------------- | --------------------------------------------------------- |
| `open`                                                                  | both    | Open the root with schemas, limits and, on child nodes, audit | `worker-runtime.js`, `db/globalstorage/start.js`          |
| `installStorageOwner`, `connectStorageOwner`                            | browser | Choose the one owner, talk to it                              | `worker-runtime.js`, `storage-owner.js`                   |
| `attachStorageIo`, `serveStorageIo`                                     | browser | Writing by a dedicated worker                                 | `storage-owner.js`, `storage-io-worker.js`                |
| `registerStorage`, `Permissions`                                        | both    | Exchange with clients, peers and child nodes under grants     | `start.js`, `mesh`, `hosted-*`                            |
| `serveMedia`                                                            | browser | Answer range requests from files                              | `recording-route.js`, `studio-store.js`, `video-range.js` |
| `storage.keys`                                                          | both    | Node key, device keys, scope keys, lock with a password       | `identity-storage.js`, `worker-session.js`                |
| `compoundId`                                                            | both    | Record ids from entity, scope and key                         | `storage-schema.js`                                       |
| `assign`, `isDelta`, `latestTime`                                       | both    | Change fields of mutable records                              | `storage-products.js`, `scope-store.js`                   |
| `canonical`, `digest`, `createHash`, `importKey`, `exportKey`, `verify` | both    | Hashes and keys                                               | several                                                   |
| `verifyCheckpoint`, `compareAnchor`                                     | server  | Check a parent node's history                                 | `domain/node-peer.js`                                     |

## Ideas to know

- **Root**: one independent database, a folder on disk or in OPFS. One owner
  at a time.
- **Entity**: a schema with a strategy (`mutable`, `immutable`, `versioned`) and
  a sync policy (`local`, `snapshot`, `history`).
- **Revision**: every write returns one. Pass `expectedRevision` to fail with
  `ECONFLICT` instead of overwriting; `null` means "must not exist".
- **Grant**: who may `read`, `write` or `delete` what, until it is revoked.
- **Draft**: a file being written. Sealing checks it and gives a reference
  that a record then publishes.

```js
const storage = await open({ path, schema });
const { items, cursor } = await storage.query({
  entity: 'message',
  scope,
  limit: 50,
});
```

## Rules

- Only the owner opens a root. A tab calls worker units.
- No order without `sort`. Follow `cursor` until it is `null`.
- A query can fail with `EBUSY` under writes: use `query-pages.js`.
- Do not hold a storage lock while waiting for another context.
- After `storage.close()` or a replaced owner, operations fail; do not repeat
  them blindly, the new owner may have done them.
- A locked key store delays work with encrypted entities until unlock. Pass a
  `signal`.
- Contracts are trusted code, not a sandbox.
- On Node.js nothing stops a second process from opening the same folder.

## Limits to know

Known defects with effects on the application are listed in
[docs/project/defects.md](../project/defects.md). An unsupported format of a root is refused, there are no migrations.

## Work on it

Repository `metarhia/globalstorage`, Node.js 22 or later. Tests run in Node.js and Chrome. The browser bundle is
generated there and copied here by `npm run static`.
