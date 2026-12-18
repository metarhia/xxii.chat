# Security

Report problems as described in [SECURITY.md](../../SECURITY.md). Threats and
adversaries in detail: [specs/features/accounts/threat-model.md](../../specs/features/accounts/threat-model.md).
Calls, TURN and recording: [specs/features/calls/security.md](../../specs/features/calls/security.md).

## Who can read what

The site serves the code that runs in the browser. Use a site you trust.
Each open chat, ordinary group and feed has one node that can read its
entries. Closed groups belong to one node too. Devices seal the contents
of closed groups, direct chats and personal lists before sending them.

In a [direct chat](../../specs/features/chat/two-nodes.md) each person's
node stores the signed entries and sealed files. Both nodes see the
participants, devices, timing, sizes, operation types, targets, file
digests and read progress. The callee's node handles call signaling.
TURN relays packets and sees addresses and traffic volume.

A full device opens the account's keys and earlier chat history. A storage
device holds sealed copies. Only the managing device signs ordinary
account changes. The recovery key can replace it.

## Guest access

The invitation binds a contact to an HTTPS origin, node key fingerprint
and storage replica. A full device checks the remote key at the handshake
and verifies the signed description against the challenge. A mismatch
stops delivery and leaves pending entries on the device. Confirm changes
with the contact before using another invitation.

The remote node checks signed account events and both parties' consent.
It keeps foreign evidence separate from the accounts it serves. Guest
access is limited to one direct conversation, even on a public node.
A guest can deliver, check exact copies, mark messages read, upload files,
signal and call. History and downloads come from the person's own node.

A block pauses local delivery. Each node ends affected sessions, grants
and routes when it learns of a block, removal or loss of service. Unblocking
resumes waiting work. Removal keeps history. Both parties must remove the
old contact before making a fresh pair.

## Mechanisms

| Purpose            | How                                                                                                                     | Code                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Identity           | Ed25519 signature key and X25519 encryption key per device; the signing key determines the device id                    | `suite.js`, `ids.js`, `account-list.js`                                |
| Account list       | Hash-linked signed events of one managing device; the recovery code replaces it                                         | `account-list.js`                                                      |
| Encrypted data     | AES-256-GCM per entry; a closed chat key sealed by HPKE (RFC 9180) to the account keys, personal keys derived from them | `chat-entry.js`, `list-keys.js`, `account-keys.js`, `personal-list.js` |
| Exact encoding     | One canonical JSON form; a domain prefix in each hash and signature                                                     | `canonical.js`                                                         |
| Sign-in            | Single-use challenge of 30 s, bound to the node and the connection's session                                            | `auth.js`, `domain/auth.js`                                            |
| Node identity      | Key pinned at first use; a change is refused until a person reviews it                                                  | `node-trust.js`, `selected-upstream.js`                                |
| Connection         | Required Metacom sessions on node and mesh links. Mesh RPCs use `protect: true`                                         | Metacom                                                                |
| Access on the node | Admission for each method, chat rights and revocable grants for individual files                                        | `domain/admission.js`, `domain/chats.js`, `domain/blobs.js`            |
| History            | Each node signs its own chain of five-minute periods with entries. Devices verify key versions and proofs               | `domain/periods.js`, `node-history.js`                                 |
| Release integrity  | SHA-256 of each shell file; the release id is the hash of the list                                                      | `worker.js`, `release-assets.js`                                       |
| Local lock         | PBKDF2-HMAC-SHA-256 with 600 000 iterations protects the keys; default lock after 15 minutes idle or on sleep           | `session-rules.js`, `worker-session.js`                                |
| Untrusted content  | Text nodes only, no HTML from messages, checked link schemes, no remote images                                          | `markdown.js`, `markdown-view.js`                                      |

## Invariants

A change that breaks one of these is refused in review.

1. Authorization names its category: read, write, delete. An unknown rule is
   an error, not a permission.
2. Callbacks that decide access allow only on exactly `true`. A throw, a
   missing value or a closed connection denies.
3. The caller is taken from the connection, never from an argument.
4. Permissions are checked again after each wait and right before a write.
5. The Service Worker holds the browser storage lease. The node assigns
   one API thread to the storage directory.
6. No code waits for a lock of another context while it holds one.
7. The node accepts an `about` entry only from a chat owner or admin.
8. Protection never goes down silently: the connection fails or the person
   sees it.
9. Keep private signing keys out of RPC payloads, logs and errors.
10. Input from outside is limited in size and shape before any signature
    work.
11. Check membership at the node's period. A message timestamp determines
    display order.

## Node checklist

- [ ] HTTPS with a valid certificate for every public name
- [ ] `auth.origins` in `application/config/auth.js` lists the public origins
- [ ] `XXII_NODE_ADMINS` lists only accounts you trust to accept people and
      to manage the catalogue of open chats
- [ ] All listed administrators have [signed in](../operations/README.md#first-start)
      on their managing devices before general access
- [ ] `XXII_NODE_ACCESS` is `public` only if open chats and feeds may be read
      by any signed-in account, and people with file links may use them without signing in
- [ ] `XXII_TURN_SECRET` is long and random, `XXII_TURN_PRIVATE_PEERS` is off
- [ ] `XXII_STREAM_ALLOW_*` are not set
- [ ] Behind a reverse proxy, `XXII_TRUSTED_PROXIES` lists exactly its
      addresses, so that limits count visitors and not the proxy
- [ ] The process runs as its own user; only it can read the data directory
- [ ] Backups of the data directory are protected like the server: they
      contain the node's identity key

## Local data and history

A password locks local keys. Protect the browser profile and node backups
as well. Compare the node fingerprint before accepting an identity change.
A change in signed history has a [separate review](../../specs/features/chat/signed-history.md#trusting-the-history-again).
An administrator can restart signing. Each affected person decides
whether to trust the restored history on their device.

## Reviewing a change for security

Read it with these questions: Who can call this? What if every field is
hostile? What if the account changes or the connection closes at each
`await`? What does the old client do? What is written to the log?
A change to trust, authorization or approved behaviour needs the architect
before code ([specs/adr/README.md](../../specs/adr/README.md)).
