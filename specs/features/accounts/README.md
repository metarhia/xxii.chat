# Accounts and devices

An account is a set of device keys with a signed history. There is no password, no
e-mail address and no sign-up at a node.

| Page                               | Contents                                                           |
| ---------------------------------- | ------------------------------------------------------------------ |
| [protocol.md](protocol.md)         | Encoding, keys, membership, sign-in, encryption, pairing, recovery |
| [threat-model.md](threat-model.md) | Adversaries, what is protected against them, what is not           |

Who may call what on a node: [server API](../../api/server.md). Where keys and records
are kept: [data model](../../../docs/architecture/data-model.md). Security for
operators and reviewers: [docs/security](../../../docs/security/README.md).

## Decisions

| Topic        | Decision                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Account      | Its id is the hash of its first signed record. A node cannot create, change or take an account                             |
| Device       | Each installation has own keys. Private keys never leave it, and are not copied when a device is linked                    |
| Authority    | One managing device signs every change of the membership. The role can be handed over                                      |
| Fork         | Two different changes after the same point are a conflict. Changes and new keys stop until recovery; nothing is joined     |
| Cryptography | One suite, `xxii-md-v1`, from Web Crypto. Another suite is refused, there is no fallback                                   |
| Encoding     | One canonical JSON form. Bytes that are not canonical are refused                                                          |
| Pairing      | By a secret in a QR code or link, or by a short code with digits that both people compare. A person approves on both sides |
| Recovery     | An optional code that the person keeps. Without it a lost managing device cannot be replaced                               |
| Password     | Optional; it locks the private keys on this device                                                                         |
| Nodes        | Keep encrypted data for delivery and never get a key. A node is not a device of an account                                 |

## Permissions of a device

| Permission         | Allows                                           |
| ------------------ | ------------------------------------------------ |
| `read-personal`    | Read personal data and receive its keys          |
| `write-personal`   | Change personal data                             |
| `read-direct`      | Read direct conversations and receive their keys |
| `send-message`     | Write in conversations and channels              |
| `receive-call`     | Take part in calls                               |
| `store-ciphertext` | Keep encrypted data for others                   |
| `relay`            | Pass encrypted data on                           |

Presets: `interactive` (all of them), `storage`, `relay`. The managing device is not a
permission but the `admin` of the membership.

## What people can do

| Action                 | Where                  | Result                                                                    |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------- |
| Link a device          | Settings > Profile     | The new device gets its permissions and, if chosen, earlier data          |
| Change permissions     | on the managing device | Less reading also changes the keys for later data                         |
| Remove a device        | on the managing device | It gets no new keys. What it already has stays on it                      |
| Hand over management   | on the managing device | The other device has to accept                                            |
| Create a recovery code | on the managing device | Shown once; a new code replaces the old one                               |
| Recover                | on a new device        | It becomes the managing device; the person chooses which devices stay     |
| Lock with a password   | Settings > Security    | Keys open after the password; locks on request, after idle time and sleep |
