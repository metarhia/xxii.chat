# GlobalStorage

The database of the node and of every browser: typed records, files,
indexes, synchronization, history, conflicts, keys and proofs, with the same
API in both places.

Full text: [reference/globalstorage/README.md](reference/globalstorage/README.md),
types: [globalstorage.d.ts](reference/globalstorage/globalstorage.d.ts). What
XXII.chat stores: [docs/architecture/data-model.md](../architecture/data-model.md).

## What XXII.chat uses

| Export                                                                                               | Side    | Use                                                                                       | Code                                                            |
| ---------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `open`                                                                                               | both    | Open the root with schemas and limits, plus period hashes on the node                     | `worker-runtime.js`, `db/globalstorage/start.js`                |
| `installStorageOwner`, `connectStorageOwner`                                                         | browser | Choose the one owner, talk to it                                                          | `worker-runtime.js`, `storage-owner.js`                         |
| `attachStorageIo`, `serveStorageIo`                                                                  | browser | Writing by a dedicated worker                                                             | `storage-owner.js`, `storage-io-worker.js`                      |
| `Permissions`                                                                                        | both    | Grants for file transfers                                                                 | `db/globalstorage/start.js`, `domain/blobs.js`, `node-blobs.js` |
| `serveMedia`                                                                                         | browser | Answer range requests from files                                                          | `recording-store.js`, `studio-store.js`, `file-service.js`      |
| `storage.keys`                                                                                       | both    | Node key, device keys, scope keys, lock with a password                                   | `identity-storage.js`, `worker-session.js`                      |
| `compoundId`                                                                                         | both    | Record ids from entity, scope and key                                                     | `storage-schema.js`                                             |
| `entryLog`, `entryCopy`                                                                              | both    | Append entries on the node; store verified pages on devices under the storage of the node | `domain/chats.js`, `chat-lists.js`                              |
| `canonical`, `digest`, `createHash`, `importKey`, `exportKey`, `verify`                              | both    | Hashes and keys                                                                           | several                                                         |
| `storage.periods`                                                                                    | server  | Sign one chain of records of periods, prove entries, hold the clock                       | `domain/periods.js`                                             |
| `comparePeriodRecords`, `compareRecordReference`, `verifyEntryProof`, `verifyNodeKeys`, `periodHash` | browser | Check the records, proofs and key history of the node                                     | `node-history.js`                                               |

## Lists and proofs

`entryLog` gives a node a list for an entity and scope. Each entry has a
position, a period, an operation id, a content digest and links to earlier
entries. A device keeps a verified `entryCopy` for each chat and source
replica. The same signed operation can have different positions and proofs
on [two nodes](../../specs/features/chat/two-nodes.md).

`read` and `scan` end a page early when its contents take more than 8 MiB in
memory. A short page is not the end of the list: go on from `next` until it
is `null`. `store` of a copy applies the erasures of a page only with
`{ erasures: true }`. Pass it for pages of the list's own node, never for
entries that another device sent.

The node signs one record per five-minute UTC period with entries. Its
Merkle root covers the latest head of every list. Each node keeps one
chain of these records. Previous and skip links let a device check a path
back to a record it kept. Each signing key version names its first record.
The key history links successive public keys. The signing key is separate
from the Metacom identity. See [signed history](../../specs/features/chat/signed-history.md).

XXII.chat declares `account-entry` as a ledger. Each append names the
expected head. Ledger entries cannot be erased. A ledger pins a proof for
each period in which it grows. The library also keeps contract calls in a
separate `invocations` list per contract. XXII.chat uses its own RPC
methods for account and chat writes.

## Records and files

A record has an entity, scope and id. Pass its `revision` to replace only
the version read, or `null` to create it only if absent. A mismatch returns
`false`. A file starts as a draft. Sealing it gives a reference. The node
uses `registerStorage` with `binaryOnly: true`. It exposes `manifest`,
`prepare`, `readRanges`, `writeRanges` and `finish` under file grants.

For encrypted record synchronization, the library sends a fresh `nonce`
on each sealed call. The client checks the response against that nonce.
XXII.chat uses its own list methods for records.

## Rules

- Only the owner opens a root. A tab calls worker units.
- No order without `sort`. Follow `cursor` until it is `null`.
- A query can fail with `EBUSY` under writes: use `query-pages.js`.
- Do not hold a storage lock while waiting for another context.
- After `storage.close()` or a replaced owner, operations fail; do not repeat
  them blindly, the new owner may have done them.
- A locked key store delays work with encrypted entities until unlock. Pass a
  `signal`.
- Use one process per data directory. An opening detected by the period
  service can stop signing. It does not coordinate simultaneous writers.

## Limits to know

Known defects with effects on the application are listed in
[docs/project/defects.md](../project/defects.md). An unsupported storage format stops
startup. Preserve the root for diagnosis.

## Work on it

Repository `metarhia/globalstorage`, Node.js 22 or later. Tests run in Node.js and Chrome. The browser bundle is
generated there and copied here by `npm run static`, together with the
[Metautil bundle](metautil.md#one-copy) it imports.
