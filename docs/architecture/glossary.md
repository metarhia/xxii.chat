# Glossary

| Word                          | Meaning                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| Account, user                 | A person: `userId`, 64 hex characters, the hash of the genesis record                             |
| Device, installation          | One browser profile with its own keys: `deviceId`, derived from its public signing key            |
| Genesis                       | The first signed record of an account                                                             |
| Membership                    | The signed chain of events that says which devices belong to an account and what each may do      |
| Admin, managing device        | The one device that may change the membership                                                     |
| Account head                  | The position and event id at the end of the signed account list                                   |
| Recovery package              | Recovery material kept offline to appoint a new managing device                                   |
| Pairing, linking              | Adding a device to an account                                                                     |
| SAS                           | Short code compared on both devices during pairing                                                |
| Node                          | One XXII.chat server. Also _endpoint_ or _origin_ when the address matters                        |
| Guest session                 | A full device signed in to a contact's node for one direct chat                                   |
| Home                          | A node origin, identity fingerprint and storage replica id                                        |
| Ledger                        | A list with an expected head on append and no erasure                                             |
| Period record                 | A signed root over all list heads for a five-minute period with entries                           |
| Uplink, upstream              | The node an installation connects to                                                              |
| Node administrator            | A listed account on its managing device, able to admit people and manage the catalogue            |
| Scope                         | The unit of access and synchronization, for example `chat:open:<id>`                              |
| Open chat                     | A chat that accounts can read without joining its roster, subject to node admission               |
| Protected                     | Data sealed on devices. The node sees headers and ciphertext                                      |
| Personal                      | Protected data of one account, shared between its own devices                                     |
| Direct                        | Sealed chat on both accounts’ devices and home nodes                                              |
| Local                         | State kept by one installation or node                                                            |
| Record, entity                | A stored object and its type                                                                      |
| Mutable, versioned, immutable | GlobalStorage collection kinds: CRDT fields, revision graph, write once                           |
| Head                          | Latest position and hash of a list, or a tip of a record’s revision graph                         |
| Compound id                   | A record id made from parts, such as entity, scope and external id                                |
| Root                          | A storage directory in OPFS or on disk                                                            |
| Owner                         | The one context that may write a root: the Service Worker, or the owner thread of the server      |
| Lease, generation (storage)   | The owner's right to write and its number; writes of an older generation are refused              |
| Delegated I/O                 | File work done by a dedicated worker for the owner                                                |
| Mesh                          | WebRTC data links between devices. One tab, the _leader_, runs them                               |
| Call link                     | An invitation to a call, or the WebRTC media connection between participants                      |
| Endpoint session              | Metacom's authenticated encryption between two ends, above TLS or DTLS                            |
| Pin                           | The stored key of a node; another key is refused. Also: an item kept at the top of the sidebar    |
| Relay                         | TURN forwards packets. A participant in a group call can forward media within that call           |
| Swarm, room                   | Viewers of one file who exchange its chunks                                                       |
| Stage, backstage              | Who is in the program picture and who waits                                                       |
| Program                       | The composed picture and sound that is recorded or streamed                                       |
| Release                       | A set of shell files with one id; the worker installs it as a whole                               |
| Worker contract               | A number that changes when old tabs cannot talk to the new worker                                 |
| Bundle, vendored file         | `metacom.js`, `globalstorage.js`, `metautil.js` in `application/static`, copied from the packages |
| Architect                     | The human who owns the decisions in [adr/](../../specs/adr/README.md)                             |
