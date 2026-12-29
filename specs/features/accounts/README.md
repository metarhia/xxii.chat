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

| Topic        | Decision                                                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account      | Its id is the hash of its first signed record. A node cannot create, change or take an account                                                        |
| Device       | Each installation has own keys. Private keys never leave it, and are not copied when a device is linked                                               |
| Authority    | One managing device signs every change of the membership. The role can be handed over                                                                 |
| Lost change  | Of two changes after one point the node keeps the first. The other is refused, and its device names the change that came first and offers "Try again" |
| Cryptography | One suite, `xxii-md-v1`, from Web Crypto. Another suite is refused, there is no fallback                                                              |
| Encoding     | One canonical JSON form. Bytes that are not canonical are refused                                                                                     |
| Pairing      | By a secret in a QR code or link, or by a short code with digits that both people compare. A person approves on both sides                            |
| Recovery     | An optional code that the person keeps. Without it a lost managing device cannot be replaced                                                          |
| Password     | Optional; it locks the private keys on this device                                                                                                    |
| Nodes        | Keep encrypted data for delivery and never get a key. A node is not a device of an account                                                            |
| Service      | A node serves an account only after its administrator accepts it, and may withdraw service later                                                      |

## Whom a node serves

An account is created freely on a device. A node serves it only after an
administrator of the node accepts it. The node keeps one record per account,
local to the node: the state, who decided and when, an optional reason for
the person and the history of changes. Every call of a client passes one
guard, `domain.admission.check`, with one rule per method; a method without
a rule is refused.

| Standing      | What the node gives                                                    |
| ------------- | ---------------------------------------------------------------------- |
| Not signed in | Sign-in, joining a pairing, the list of methods                        |
| Unknown       | One request for service with a note                                    |
| Requested     | The state of the request                                               |
| Refused       | The state and the reason                                               |
| Accepted      | Everything that the kind of the device allows                          |
| Withdrawn     | For 30 days: download of its own data, without writing, calls or relay |

- Administrators are the accounts in `XXII_NODE_ADMINS`. They are always
  accepted. Only the managing device of such an account (`admin` of its
  membership) can decide on requests, withdraw access and manage the
  catalogue of open chats. **Settings → Node access** shows the Person ID
  to list.
- An account signs in on the node before anybody can
  [add it to a chat](../../api/server.md#chats-with-members). An accepted
  account can still lack its list here: an administrator who never signed
  in, or an account accepted after a refusal, until its next sign-in.
- A private node gives nothing else before acceptance: no chats, names,
  presence, calls, videos, relay or TURN credentials.
- Withdrawing an account and removing a device also revoke their
  [TURN credentials](../calls/security.md#turn).
- A public node also lets signed-in accounts that it does not serve read
  open chats and feeds.
- On a public node anyone with a valid link may watch its video without
  signing in. A private node requires an accepted account. Viewers can
  also watch through a readable entry of an open chat or feed.
- Before acceptance a public node allows only 16 guest connections per
  [address](../../api/server.md#limits-by-address).
- Requests are limited to 20 per hour and address and 1 024 waiting in all.
- A refused or withdrawn account cannot ask again; an administrator can
  accept it.
- Each decision ends all sessions of the account at once; the devices sign
  in again and get the new standing without a reload.
- A linked device belongs to the account and gets its standing.

## Kinds of a device

| Kind      | Shown as               | Allows                                 |
| --------- | ---------------------- | -------------------------------------- |
| `full`    | Reads everything       | Reads and writes everything it belongs |
| `storage` | Keeps encrypted copies | Keeps encrypted data without reading   |

There are no single rights and no change of kind: fewer rights means
removing the device and adding it again as a new one. A removed device never
comes back. The managing device is not a kind but the `admin` of the account
list, always a full device.

## Recovery reminder

An account with one full device and no recovery code loses everything in
closed chats when that device is lost. From the first own message or the
first accepted contact on, the chat view shows one line about it with
"Set up recovery" and "Later". "Later" hides it for 7 days, the third "Later"
for good. An open tab checks again when the seven days end, even if
the device list did not change. Two full devices or a recovery code end it. The devices page always
keeps its own warning. On a removed device the same line says that it was
removed and gets nothing new, with "Details" opening the devices page.

## What people can do

| Action                 | Where                  | Result                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Link a device          | Settings > Profile     | One question: may it read everything (full), or only keep encrypted copies (storage)                                                                                                                                                                                                                                                          |
| Remove a device        | on the managing device | It gets no new keys and can never come back. What it already has stays on it. Fewer rights means removing it                                                                                                                                                                                                                                  |
| Hand over management   | on the managing device | The other device has to accept                                                                                                                                                                                                                                                                                                                |
| Create a recovery code | on the managing device | Shown once; a new code replaces the old one. A lone full device is reminded of it, see below                                                                                                                                                                                                                                                  |
| Recover                | on a new device        | The recovery code and the account ID are enough while the node is there; the node shows the current devices. A backup file is needed only without the node, and then shows the devices it holds. The new device becomes the managing device, the person picks the devices that stay; earlier encrypted data opens after one of them is online |
| Lock with a password   | Settings > Security    | Keys open after the password; locks on request, after idle time and sleep                                                                                                                                                                                                                                                                     |
