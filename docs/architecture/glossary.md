# Glossary

| Word                          | Meaning                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- |
| Account, user                 | A person: `userId`, 64 hex characters, the hash of the genesis record                                   |
| Device, installation          | One browser profile with its own keys: `deviceId`, the hash of its public key                           |
| Genesis                       | The first signed record of an account                                                                   |
| Membership                    | The signed chain of events that says which devices belong to an account and what each may do            |
| Admin, managing device        | The one device that may change the membership                                                           |
| Generation (membership)       | A number that grows with admin transfer and recovery; a higher one wins                                 |
| Recovery package              | An offline text secret that can appoint a new managing device                                           |
| Pairing, linking              | Adding a device to an account                                                                           |
| SAS                           | Short digits that two people compare to detect a man in the middle                                      |
| Node                          | One XXII.chat server. Also _endpoint_ or _origin_ when the address matters                              |
| Uplink, upstream              | The node (or parent node) an installation or child node synchronizes with                               |
| Operator                      | A device allowed to change what a node hosts                                                            |
| Scope                         | The unit of access and synchronization, for example `hosted:chat:general`                               |
| Hosted                        | Shared channel data that a node may hold in clear text                                                  |
| Protected                     | End-to-end encrypted data; a node sees only ciphertext                                                  |
| Personal                      | Protected data of one account, shared between its own devices                                           |
| Direct                        | Protected data of two accounts                                                                          |
| Local                         | Data that never leaves the installation                                                                 |
| Record, entity                | A stored object and its type                                                                            |
| Mutable, versioned, immutable | GlobalStorage collection kinds: CRDT fields, revision graph, write once                                 |
| Head                          | The newest version of a record; two heads are a conflict                                                |
| Compound id                   | A record id made from parts, such as entity, scope and external id                                      |
| Root                          | A storage directory in OPFS or on disk                                                                  |
| Owner                         | The one context that may write a root: the Service Worker, or the owner thread of the server            |
| Lease, generation (storage)   | The owner's right to write and its number; writes of an older generation are refused                    |
| Delegated I/O                 | File work done by a dedicated worker for the owner                                                      |
| Edit registration             | A record's "someone is editing" mark; advice, never a lock                                              |
| Mesh                          | WebRTC data links between devices. One tab, the _leader_, runs them                                     |
| Call link                     | A WebRTC connection of a call, separate from the mesh                                                   |
| Endpoint session              | Metacom's authenticated encryption between two ends, above TLS or DTLS                                  |
| Pin                           | The stored key of a node; another key is refused. Also: an item kept at the top of the sidebar          |
| Relay                         | A TURN server, a participant that forwards media, or a node that stores ciphertext: the text says which |
| Swarm, room                   | People watching one shared video, who exchange its pieces                                               |
| Stage, backstage              | Who is in the program picture and who waits                                                             |
| Program                       | The composed picture and sound that is recorded or streamed                                             |
| Release                       | A set of shell files with one id; the worker installs it as a whole                                     |
| Worker contract               | A number that changes when old tabs cannot talk to the new worker                                       |
| Bundle, vendored file         | `metacom.js`, `globalstorage.js`, `metautil.js` in `application/static`, copied from the packages       |
| Architect                     | The human who owns the decisions in [adr/](../../specs/adr/README.md)                                   |
