# Scope

## In scope

| Area              | What is included                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Chats and feeds   | Open, ordinary and closed chats, replies, threads by colour, quotes, edit, delete, pins, reactions, votes, Markdown, search, drafts |
| Direct messages   | Requests, accept, decline, block; signed and encrypted; delivery states; all devices of both sides                                  |
| Contacts          | Invite links, presence by account, mentions, profile photos, verification of contact identity                                       |
| Files             | Attachments up to 10 MB in chats, protected files between own devices, previews, shared media view                                  |
| Calls             | Group and direct calls, lobby, roles, screen sharing, own STUN and TURN, relay by a participant                                     |
| Recording         | Local recording with layouts, consent and opt-out, library, editor, export, recovery of interrupted files                           |
| Studio and stream | Scenes, overlays, backstage, live streaming over WHIP, sharing a video by a watch link                                              |
| Account           | Device linking by QR, link, code or fingerprint; full or storage devices; removal; admin transfer; recovery package                 |
| Storage           | OPFS and IndexedDB, conflict handling, usage report, clear and reset                                                                |
| Protection        | Password lock, endpoint sessions with a pinned node key, protection labels                                                          |
| Nodes             | Account admission, catalogue of open chats and feeds, file transfers and signed history                                             |
| App               | Installable PWA with verified offline releases, themes, notifications, keyboard control, phone layout                               |

## Out of scope

| Not included                                        | Why                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| Native mobile or desktop applications               | The PWA is the client                                                    |
| Accounts by phone, email or a third-party login     | Identity is the device keys                                              |
| Phone calls, SMS and bridges to other messengers    | Not part of the vision                                                   |
| Moderation tools beyond owner and operator controls | One community with people who know each other is the case it is made for |
| Storing recordings on the server                    | Recordings are local by design                                           |
| Transcoding on the server                           | Dependency-free servers; streaming services do it                        |
| Migration of data from versions before 0.2.0        | Old storages are refused and must be removed                             |
| Calls of more than 8 people                         | Every browser sends to every other one                                   |
| PIN and biometric unlocking                         | Only a password protects the keys                                        |
| Forward secrecy                                     | See the [threat model](../features/accounts/threat-model.md)             |
| Browsers other than Chrome                          | Not tested, no support statement                                         |
| Multi-tenant hosting                                | One community per node                                                   |

## Constraints

- Node.js 24 or later on the server, a current browser with OPFS, Web Locks,
  Service Workers and Web Crypto Ed25519/X25519 on the client.
- One Node.js process and one storage owner thread per node.
- No new dependency without the architect's approval.
- Browser bundles of the libraries are generated, never edited.
- No AsyncLocalStorage; data is passed explicitly.

## Assumptions

- A node is reached over HTTPS by a name with a valid certificate. Plain HTTP
  is for localhost and other loopback addresses.
- Users keep the recovery package offline. Without it a lost managing device
  cannot be replaced.
- Operators open the API, STUN/TURN and relay ports
  ([docs/operations/README.md](../../docs/operations/README.md)).
