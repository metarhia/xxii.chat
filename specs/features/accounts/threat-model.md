# Threat model

Protected are the private keys of devices, the authority over an account, the content of direct
conversations, personal data and files, and their keys.

Trusted are the person's own devices, the moment when people compare digits or scan a code, and the site
that delivers the application. Not trusted are the network, nodes as stores and relays, TURN servers,
other accounts and their devices, and clocks.

## Adversaries

| Adversary                      | What it can try                                                                  | Protection                                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Node or relay                  | Drop, delay, replay or change data; show an old membership; interfere in pairing | Signed and encrypted operations, membership checked by each device, pairing authenticated by a secret or compared digits |
| Another account or fake device | Claim an id, ask for data of others, send wrong or too much data                 | Identity from the authenticated connection, a check of rights per scope, limits before any expensive work                |
| Revoked device                 | Use old keys, send operations made before or after its removal                   | A new account key without it, so new chat and personal keys; the node takes no entry from it after its removal           |
| Person with an invitation      | Join before the real device, guess a code, use an old link                       | One use, a short life, approval with the fingerprint, few attempts for codes                                             |
| Replay                         | Send an event, answer, operation or envelope again or elsewhere                  | Purpose, account, scope, position and recipient are under each signature; ids are used once                              |
| Wrong clock                    | Change the order, extend the life of a challenge                                 | Order comes from hash chains; only the verifier's clock limits a challenge                                               |
| Restored or copied storage     | Go back to an older state, use one device twice                                  | The highest accepted state is remembered; keys and nonces of operations depend on a random salt                          |
| Mixed up accounts              | Present data of one account or conversation in another                           | Strict grammar of scopes; scope and account are signed and authenticated by the encryption                               |
| Flood                          | Connections, sign-ins, codes, storage                                            | Limits by connection, address, account and size; bounded queues                                                          |
| Another site                   | Use a sign-in or an invitation at a different origin                             | The origin is part of the challenge and the invitation                                                                   |

## Compromised device

|                                            | Ordinary device                    | Managing device                                                        |
| ------------------------------------------ | ---------------------------------- | ---------------------------------------------------------------------- |
| Reads                                      | What its rights allow              | The same, and it can admit a device with more                          |
| Writes                                     | As itself                          | As itself                                                              |
| Changes devices, rights, the recovery code | No                                 | Yes                                                                    |
| What the person can do                     | Remove it from the managing device | Recover with the code; without a code the account cannot be taken back |

Whoever has the recovery code can take over the account.

## Limits of the design

1. A revocation takes effect for a device when it learns about it. A device without a connection
   continues to trust the revoked one until then.
2. There is no forward secrecy. Somebody with a device's key can read everything that was encrypted for it.
3. A removed device keeps what it already has.
4. Nodes and relays see ids of accounts and devices, scopes, times and sizes.
5. Code that runs in the origin of the application, for example a malicious extension, can read what the
   application can read. Without a password, so can a person with access to the browser profile. With one, that
   person can still read what the device stores in clear text, see
   [Encryption at rest](../../../docs/architecture/data-model.md#encryption-at-rest).
6. Digits that people compare stop an attacker with a chance of 1 in 10⁸ for each attempt. The secret of a
   QR code or link has 128 bits.
7. The managing device and somebody with the recovery code can act at the same time in separated networks. The
   conflict is found when they meet; it cannot be prevented.
8. Quantum computers are outside the model.

## Rules for code

- Private key bytes are never in RPC, logs, exports or errors.
- The principal comes from the connection, never from an argument.
- Input is limited and canonical before a signature is checked.
- An unknown version, suite or purpose, a missing proof and a missing key all refuse.
- A conflict in the membership stops changes and distribution of keys.
