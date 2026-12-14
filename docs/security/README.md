# Security

How to report a problem: `SECURITY.md` in the repository root. Threats and
adversaries in detail: [specs/features/accounts/threat-model.md](../../specs/features/accounts/threat-model.md).
Calls, TURN and recording: [specs/features/calls/security.md](../../specs/features/calls/security.md).

XXII.chat is a prototype. It had internal design and code reviews, and no
external audit. Do not rely on it where a leak would endanger someone.

## Whom you trust with what

| Party                                  | Can read                                                              | Cannot                                                  |
| -------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------- |
| Node operator                          | Channels it hosts, who is online, who writes to whom and when, sizes  | Read direct messages, personal data or protected files  |
| TURN server                            | Addresses and amounts of traffic                                      | Read media or data                                      |
| Own linked device                      | Everything its permissions allow                                      | Change the account, unless it is the managing device    |
| Contact                                | What you send to them                                                 | Your other conversations                                |
| Someone with your open browser profile | Channel messages, drafts, recordings; keys too, if no password is set | Keys, while the app is locked by a password             |
| The site that serves the app           | Everything: it delivers the code                                      | Change the code unnoticed by a reader of the repository |

The last row matters most: whoever controls the node's files controls the
app people run from it. Use a node you trust, or your own.

## Mechanisms

| Purpose            | How                                                                                                         | Code                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Identity           | Ed25519 signature key and X25519 encryption key per device; ids are key hashes                              | `suite.js`, `identity-records.js`            |
| Membership         | Hash-linked signed events; one managing device; forks stop changes until recovery                           | `membership.js`                              |
| Encrypted data     | AES-256-GCM, key per scope and epoch, derived per operation; keys given to each device by HPKE (RFC 9180)   | `protected-operation.js`, `key-envelopes.js` |
| Exact encoding     | One canonical JSON form; a domain prefix in each hash and signature                                         | `canonical.js`                               |
| Sign-in            | Single-use challenge of 30 s, bound to the node and the connection's session                                | `auth.js`, `domain/auth.js`                  |
| Node identity      | Key pinned at first use; a change is refused until a person reviews it                                      | `node-trust.js`, `selected-upstream.js`      |
| Connection         | TLS or DTLS, and above it a Metacom endpoint session with authenticated encryption                          | Metacom                                      |
| Access on the node | Grants with explicit read, write and delete rights per entity and scope, revocable                          | `domain/hosting.js`, `hosted-sync.js`        |
| Public authorship  | Channel records carry a signature of the writing device                                                     | `authorship.js`                              |
| Release integrity  | SHA-256 of each shell file; the release id is the hash of the list                                          | `worker.js`, `release-assets.js`             |
| Local lock         | PBKDF2-HMAC-SHA-256 with 600 000 iterations protects the keys; lock after 15 minutes of inactivity or sleep | `session-rules.js`, `worker-session.js`      |
| Untrusted content  | Text nodes only, no HTML from messages, checked link schemes, no remote images                              | `markdown.js`, `markdown-view.js`            |

## Invariants

A change that breaks one of these is refused in review.

1. Authorization names its category: read, write, delete. An unknown rule is
   an error, not a permission.
2. Callbacks that decide access allow only on exactly `true`. A throw, a
   missing value or a closed connection denies.
3. The caller is taken from the connection, never from an argument.
4. Permissions are checked again after each wait and right before a write.
5. A replaced storage owner cannot write: every write checks the generation.
   Locks are never stolen.
6. No code waits for a lock of another context while it holds one.
7. Edit reservations are advice and never block a write.
8. Protection never goes down silently: the connection fails or the person
   sees it.
9. Private key bytes never appear in RPC, logs, exports or errors.
10. Input from outside is limited in size and shape before any signature
    work.
11. No security decision uses the sender's clock.

## Node checklist

- [ ] HTTPS with a valid certificate for every public name
- [ ] `auth.origins` in `application/config/auth.js` lists the public origins
- [ ] `operatorDeviceIds` in `application/config/hosting.js` lists only your own
      devices
- [ ] `XXII_TURN_SECRET` is long and random, `XXII_TURN_PRIVATE_PEERS` is off
- [ ] `XXII_STREAM_ALLOW_*` are not set
- [ ] The process runs as its own user; only it can read the data directory
- [ ] Backups of the data directory are protected like the server: they
      contain the node's identity key
- [ ] Child node tokens are different per child

## Limits of the design

| Limit                                                                | Consequence                                                                |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Trust on first use for node keys                                     | The first connection can be attacked; compare fingerprints when it matters |
| No forward secrecy                                                   | A stolen device key opens all earlier data wrapped for it                  |
| Revocation spreads with synchronization                              | A device that is offline trusts a revoked one until it learns              |
| Revoked devices keep what they already have                          | Revocation is not remote deletion                                          |
| OPFS is readable by anything that controls the origin or the profile | The password protects keys, not the clear text of channels                 |
| Recording opt-out is honoured by clients, not enforced               | A changed client can ignore it                                             |

## Reviewing a change for security

Read it with these questions: Who can call this? What if every field is
hostile? What if the account changes or the connection closes at each
`await`? What does the old client do? What is written to the log?
A change to trust, authorization or approved behaviour needs the architect
before code ([specs/adr/README.md](../../specs/adr/README.md)).
