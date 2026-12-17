# Data model

Source of truth: `application/static/storage-schema.js`, used by both the
browser and the node. `application/schemas/*.js` describes some entities in
Metaschema syntax, but storage does not read it.

## Identity of a record

Application objects have [globally unique IDs](../../specs/adr/003-records.md).
For hosted messages the tab uses this ID directly. The worker checks the
current scope and access rights on every page.

The storage key `compoundId(entity, scope, externalId)` is the canonical
JSON array text of the three parts, at most 1 024 bytes. All replicas
derive the same key for the same record. Hosted entities and the two
preference entities also keep `externalId` as an indexed field.

## Scopes

| Scope                 | Meaning                                   | Who writes                            | Kept by                                 |
| --------------------- | ----------------------------------------- | ------------------------------------- | --------------------------------------- |
| `hosted:chat:<id>`    | A channel; `<id>` is `[a-z0-9-]`, 1 to 64 | signed-in devices with `send-message` | node and installations that selected it |
| `hosted:feed:<id>`    | A feed                                    | the same                              | the same                                |
| `personal:<userId>`   | One account, all its devices              | own devices with `write-personal`     | own devices; node as ciphertext         |
| `direct:<low>_<high>` | Two accounts, ids sorted                  | devices with `send-message`           | both sides; node as ciphertext          |
| `local:<name>`        | This installation only                    | the Service Worker                    | this installation                       |

## Entities

| Group                | Entities                                                                                                                                                                                       | Kind      | Sync                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------- |
| Hosted content       | `author`, `chat`, `feed`, `message`, `post`, `call`, `recording`, `file`, `vote`, `reaction`, `profile-photo`, `folder`, `entry`, `contactRequest`                                             | mutable   | `snapshot`                 |
| Stored bytes         | `attachment-bytes`, `opaque-blob`, `opaque-envelope`                                                                                                                                           | immutable | `snapshot`                 |
| Opaque operations    | `opaque-operation`                                                                                                                                                                             | mutable   | `local`                    |
| Membership evidence  | `membership-event`, `membership-genesis`                                                                                                                                                       | immutable | `local`                    |
| Conversations        | `conversation-evidence`                                                                                                                                                                        | versioned | `local`                    |
| Keys and journals    | `scope-key`, `scope-state`, `pairing-journal`, `enrollment-merge`, `local-private-preference`                                                                                                  | mutable   | `local`, encrypted at rest |
| Settings             | `local-preference`, `app-settings`, `call-settings`, `contact-volume`, `profile`, `device-labels`, `subscriptions`                                                                             | mutable   | `local`                    |
| Personal collections | `contacts`, `saved-messages`, `followed-threads`, `blocked-contacts`, `hidden`, `sidebar-pins`, `video-playlists`, `playlist-items`, `video-history`, `read-marks`, `drafts`, `receipt`        | mutable   | `local`                    |
| Local media          | `local-recording`, `local-recording-poster`, `local-video`, `local-video-poster`, `local-file`, `local-studio-asset`, `local-studio-settings`, `attachment`                                    | mutable   | `local`                    |
| Protected files      | `file-state`, `protected-binary`, `protected-manifest`, `recording-publication`, `recording-publisher`                                                                                         | mutable   | `local`                    |
| Node and hosting     | `selected-uplink`, `hosted-selection`, `hosted-access`, `hosting`, `opaque-scope`, `installation`, `storage-maintenance`, `membership`, `admin-transfers`, `checkpoint-sets`, `leave-requests` | mutable   | `local`                    |

"`local`" means GlobalStorage does not synchronize the record itself.
Personal collections still reach the person's other devices: their changes
travel as protected operations (`personal-*.js`), not as records.

Kinds:

- **mutable**: fields merge by last writer, with CRDT counters and sets.
- **versioned**: a graph of revisions; concurrent edits become two heads.
- **immutable**: written once.

Text search is indexed on `message.content` and `post.content`.

## Encryption at rest

| Key name               | Protects                                      |
| ---------------------- | --------------------------------------------- |
| `xxii-protected-state` | `scope-key`, `scope-state`, `pairing-journal` |
| `xxii-preferences`     | `local-private-preference`                    |
| `xxii-enrollment`      | `enrollment-merge`                            |

With a password set, these keys open only after it is entered. Hosted
messages, drafts and recordings are stored in clear text on the device.

## Permissions of a device

Seven permissions, kept in the signed membership:

| Permission         | Allows                                        |
| ------------------ | --------------------------------------------- |
| `read-personal`    | Read and receive keys of the personal scope   |
| `write-personal`   | Change personal data                          |
| `read-direct`      | Read and receive keys of direct conversations |
| `send-message`     | Write in channels and direct conversations    |
| `receive-call`     | Take part in calls                            |
| `store-ciphertext` | Keep encrypted data for others                |
| `relay`            | Pass encrypted data on                        |

Presets: `interactive` (normal device), `storage` (only `store-ciphertext`),
`relay` (only `relay`), `administrator`.

## Files and binaries

- A binary is named by hash, algorithm and size, inside a namespace. Equal
  bytes in one namespace are stored once.
- Chat attachments: up to 10 MB, clear text in the channel's namespace.
- Protected files: split into chunks (1 MiB by default, up to 16 MiB), each
  sealed and named by the digest of its ciphertext; a sealed manifest lists
  them. A node never learns the plaintext digest.
- Recordings: local binaries; publishing creates references, not copies.

## Physical layout

| Place                               | Content                                                     |
| ----------------------------------- | ----------------------------------------------------------- |
| Browser OPFS, root of GlobalStorage | records, revisions, binaries, keys, journal, meta           |
| Browser IndexedDB                   | derived indexes; rebuilt when missing                       |
| Browser Cache Storage               | releases (`xxii.release.v8`)                                |
| Browser `localStorage`              | not used; the worker puts the theme into the page it serves |
| Node `<XXII_DATA>/globalstorage`    | the same layout as OPFS                                     |
| Node memory                         | presence, calls, pairings, video rooms, rate limits         |

## Retention

| Data                          | Rule                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| Mutable and immutable records | current state only                                                                                     |
| Versioned records             | full history                                                                                           |
| Synchronization journal       | bounded by entries, age and bytes ([docs/operations/configuration.md](../operations/configuration.md)) |
| Sweep                         | every 24 hours, on both sides                                                                          |
| Deletion marks, CRDT metadata | never reclaimed (growth under heavy churn is a known limit)                                            |
| Protected mailbox on a node   | kept; new records are refused when the quota is reached                                                |
| Cached protected files        | deleted ones kept 30 days, evicted only when copies exist elsewhere (`file-retention.js`)              |

## Changing the model

1. Edit `storage-schema.js` and its `.d.ts`.
2. Decide kind, sync policy, indexes and encryption in that one place.
3. Update `hosted-sync.js` (what a device may pull and push) for hosted
   entities, and `personal-registry.js` for personal ones.
4. Extend `test/storage-schema-logic.js`.
5. There is no migration: an incompatible root is refused with "uses an
   unsupported format; remove it to start fresh". Say so in the changelog.
