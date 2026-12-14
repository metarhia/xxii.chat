# Error codes

Refusals carry a stable `code` of the form `family/reason`. The interface
turns codes into text; do not show codes to people, and do not branch on
message text.

## Server replies

| Code                                                                                                           | Meaning                                                                | What the client does              |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------- |
| `auth/required`                                                                                                | Not signed in, or the sign-in ended                                    | Sign in again                     |
| `auth/denied`                                                                                                  | The device lacks the permission                                        | Show it; do not retry             |
| `auth/revoked`, `auth/inactive`                                                                                | The device is no longer a member                                       | Offer to start anew               |
| `auth/session`                                                                                                 | No endpoint session on this connection                                 | Reconnect                         |
| `auth/busy`                                                                                                    | Too many verifications at once                                         | Retry later                       |
| `auth/limit`, `auth/too-many`                                                                                  | Too many attempts on this connection                                   | Reconnect                         |
| `auth/challenge`, `auth/expired`                                                                               | Challenge unknown, used or older than 30 s                             | Ask for a new one                 |
| `auth/audience`, `auth/binding`, `auth/origin`                                                                 | The answer was made for another node or connection                     | Stop; possible attack             |
| `auth/signature`, `auth/proof*`, `auth/device`, `auth/user`, `auth/descriptor`, `auth/branch`, `auth/position` | Invalid evidence                                                       | Show it                           |
| `auth/unknown-user`, `auth/unknown-head`                                                                       | The node does not know this membership yet                             | Send the membership proof         |
| `protocol/unsupported`                                                                                         | Other protocol version or suite                                        | Ask to update                     |
| `call/not-found`                                                                                               | No such call; with `resume` the host restores it                       | Resume or close                   |
| `call/exists`                                                                                                  | The chat has a call; its id is in `cause`                              | Join it                           |
| `call/full`, `call/limit`                                                                                      | People, cameras or screens at the limit                                | Show it                           |
| `call/locked`, `call/admin-only`, `call/forbidden`                                                             | Not allowed                                                            | Show it                           |
| `call/already-joined`                                                                                          | This account is in the direct call on another device                   | Offer to move the call            |
| `call/not-joined`                                                                                              | The participant is unknown                                             | Join again                        |
| `call/no-device`, `call/bad-action`, `call/rate`                                                               | Device offline; unknown action; too fast                               |                                   |
| `pairing/unavailable`                                                                                          | Wrong, used or expired invitation                                      | Ask for a new one                 |
| `pairing/limit`, `pairing/busy`, `pairing/exists`                                                              | Too many; try again                                                    |                                   |
| `pairing/ttl`, `pairing/size`, `pairing/sequence`, `pairing/no-peer`, `pairing/forbidden`, `pairing/invalid`   | Wrong use                                                              | Start over                        |
| `protected/storage-disabled`                                                                                   | This node keeps no private ciphertext                                  | Use peers only                    |
| `protected/scope`, `protected/forbidden`                                                                       | Not your scope                                                         |                                   |
| `protected/quota`, `protected/size`, `protected/rate`                                                          | A limit                                                                | Wait or prune                     |
| `protected/missing`, `protected/record`                                                                        | Blob absent or different                                               | Ask another source                |
| `protected/uncovered`                                                                                          | No checkpoint covers the records                                       | Write a checkpoint first          |
| `chain/*`                                                                                                      | Membership history: `unknown`, `forbidden`, `invalid`, `size`, `quota` | Synchronize membership first      |
| `conversation/*`                                                                                               | `exists`, `unknown`, `forbidden`, `invalid`, `quota`                   |                                   |
| `hosting/*`                                                                                                    | `invalid`, `busy`, `limit`, `unavailable`, `approval-required`         | For `busy` try again              |
| `nodeinfo/*`, `nodepeer/*`                                                                                     | Node description or child admission refused                            | Operator checks the configuration |
| `stream/*`                                                                                                     | `forbidden`, `rate`, `refused` (address), `failed` (no answer)         | For `failed` retry                |

Transport level replies use HTTP style numbers: 400, 403, 404, 408 (time
limit), 409, 500, 503 (queue full or shutting down).

## Library errors

| Code                                  | From                   | Meaning                                                       |
| ------------------------------------- | ---------------------- | ------------------------------------------------------------- |
| `EACCESS`                             | GlobalStorage          | The grant does not allow it                                   |
| `ECONFLICT`                           | GlobalStorage          | Another version exists; resolve or retry                      |
| `ECORRUPT`                            | GlobalStorage          | Stored data is damaged or has an old format                   |
| `EKEY`, `ELOCKED`                     | GlobalStorage          | Key missing or wrong; keys are locked                         |
| `ELIMIT`                              | GlobalStorage          | A limit was reached                                           |
| `ENOTFOUND`, `EBUSY`, `ECLOSED`       | GlobalStorage          | No such binary; in use; storage closed                        |
| `EPROTOCOL`, `ESCHEMA`, `EINVALID`    | GlobalStorage          | Wrong message, data or request                                |
| `EDETACHED`                           | GlobalStorage          | The service is shutting down                                  |
| `ESTALE`, `EUNAVAILABLE`              | GlobalStorage          | The owner was replaced; no owner answers now                  |
| `EUNTRUSTED`                          | Metacom, GlobalStorage | A key or signature is not accepted                            |
| `EHANDSHAKE`, `EPROTECTION`           | Metacom                | The endpoint session failed; a call is not sealed as required |
| `EUNENCRYPTED`                        | Metacom                | The policy refuses a connection without TLS                   |
| `ETIMEOUT`, `ECANCELED`, `ECONNRESET` | Metacom                | Time limit; cancelled; connection lost                        |

## Families inside the browser

Codes that do not leave the worker and its tabs, by area:

| Area                | Families                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Formats and crypto  | `canonical`, `hex`, `id`, `key`, `aes`, `hkdf`, `hpke`, `shape` in most families                                                               |
| Account and devices | `identity`, `genesis`, `descriptor`, `event`, `store`, `membership`, `admit`, `revoke`, `transfer`, `leave`, `device`, `permissions`, `enroll` |
| Recovery            | `recover`, `recovery`, `package`, `archive`, `rotate`                                                                                          |
| Pairing             | `pairing`, `invite`, `forward`, `qr`                                                                                                           |
| Encrypted data      | `scope`, `op`, `operation`, `envelope`, `keyring`, `log`, `outbox`, `checkpoint`, `anchor`, `snapshot`, `quarantine`, `retention`, `gc`        |
| Services            | `direct`, `personal`, `file`, `files`, `hosting`, `sync`, `peer`, `authorship`, `conversation`, `session`                                      |

To list them from the code:

```sh
grep -rhoE "(fail|coded|deny)\(\s*'[a-z-]+/[a-z0-9-]+'" \
  application/static/*.js application/domain/*.js | sort -u
```
