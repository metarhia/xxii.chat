# Account protocol

Version 1, suite `xxii-md-v1`. The modules are in `application/static` and run in the
browser and on the node. Limits are constants at the top of each module.

## Encoding

Code: `canonical.js`.

- JSON text in UTF-8: keys sorted and matching `[a-z][A-Za-z0-9]{0,31}`, no spaces,
  numbers are integers from 0 to 2⁵³ − 1, strings well formed and in Unicode NFC,
  nesting up to 6.
- Bytes are base64url without padding; ids are lowercase hexadecimal.
- A reader parses, encodes again and refuses the input if the text differs. Size is
  checked before parsing, exact field names before any use.
- The input of every signature and key derivation, and of the hashes that make ids, starts with `xxii/v1/<purpose>` and a zero
  byte. Purposes are a fixed list, so a signature for one purpose is never valid for
  another.

## Suite

Code: `suite.js`, `hpke.js`.

| Purpose        | Primitive                                                        |
| -------------- | ---------------------------------------------------------------- |
| Signature      | Ed25519. A non-canonical `S` is refused                          |
| Key agreement  | X25519. Keys of small order and an all-zero secret are refused   |
| Hash, MAC, KDF | SHA-256, HMAC-SHA-256, HKDF-SHA-256                              |
| Encryption     | AES-256-GCM, nonce of 96 bits, tag of 128 bits                   |
| Key wrapping   | HPKE base mode (RFC 9180) with X25519, HKDF-SHA-256, AES-256-GCM |

## Identifiers

Code: `ids.js`.

| Id           | Form                                                                     |
| ------------ | ------------------------------------------------------------------------ |
| Device       | Hash of the algorithm number and the public signature key, 64 hex digits |
| Account      | Hash of the body of the genesis                                          |
| Event        | Hash of the body of the event                                            |
| Conversation | Both account ids, the smaller first, joined by `_`                       |
| Others       | 16 random bytes as base64url                                             |

## Device descriptor

`{ v, deviceId, sign, enc, name, kind, sig }`: both public keys, a name of up to 32
characters and a kind (`desktop`, `mobile`, `tablet`, `server`), signed by the device.

## Membership

Code: `membership.js`, `membership-store.js`, `membership-sync.js`.

The **genesis** `{ v, suite, created, device, recovery, nonce, sig }` is signed by the
first device, which becomes the managing one. Each later change is an **event**
`{ v, userId, gen, seq, prev, issuer, action, time, payload, sig }` of up to 4 KiB.

| Action            | Payload                                                  | Effect                                                           |
| ----------------- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| `admit`           | descriptor, permissions, history `full` or `none`, proof | Adds a device that has signed this position of the chain         |
| `revoke`          | device, `epoch` + 1, reason                              | Removes a device; its id is never accepted again                 |
| `permissions`     | device, permissions, `epoch` + 1 when reading is reduced | Changes the rights of a device                                   |
| `transfer-admin`  | device, its signed acceptance                            | Makes it the managing device                                     |
| `rotate-recovery` | public keys of the code or nothing, serial + 1           | Registers or removes the recovery code                           |
| `checkpoint`      | scope, epoch, number, Merkle root                        | Certifies which operations were accepted                         |
| `recover`         | descriptor, devices to keep, higher `epoch`, new code    | Signed with the recovery code: new managing device, `gen` higher |

- `prev` is the id of the event before it and `seq` grows by one. Only the managing
  device issues events, except `recover`.
- The last device and the managing device cannot be revoked. An account has at most 32
  devices.
- `time` is for display and decides nothing.
- A device keeps the highest state that it accepted and refuses an older one.
- Two events with the same predecessor are a conflict. Both stay as evidence, changes
  and distribution of keys stop, and `recover` at a higher `gen` ends it.

## Sign-in

Code: `auth.js`, `application/domain/auth.js`.

1. The node sends a challenge: id, nonce, its role, the hash of the origin as
   `audience`, and a life of at most 30 s.
2. The device signs the hash of the challenge together with the account, the device, the
   position in the membership, and a value exported from the Metacom session of this
   connection. It sends its membership, up to 64 events, or from a checkpoint on when
   the history is longer.
3. The node checks signature, audience, session and membership. The challenge is used
   once. The principal belongs to this connection and ends with it.

The exported value binds the answer to the connection, so a machine in the middle cannot
pass it on. Peers of a direct link authenticate each other by their Metacom sessions and
check the membership of the account that the other one claims.

The browser keeps the key of a node after the first connection. Another key is refused
until a person accepts it: `node-trust.js`.

## Keys of a scope

Code: `keyring.js`, `key-envelopes.js`, `scope-store.js`.

- A scope is `personal:<userId>` or `direct:<conversation>`. A content key of 32 random
  bytes belongs to a scope, an account and an epoch. The epoch is that of the membership
  when the key was made. In a conversation each side makes own keys.
- A key is sent to each device in an **envelope**: HPKE to the encryption key of the
  device, with scope, owner, epoch, sender, recipient and admission bound to it, signed
  by the sender.
- Only a device with the right to read gets an envelope. `history: none` gives only keys
  from the admission on.
- A revocation or less reading raises the epoch. An operation with a key of an earlier
  epoch than the membership it names is refused.

## Protected operations

Code: `protected-operation.js`, `operation-auth.js`, `protected-log.js`,
`protected-journal.js`.

```text
header = { v, scope, userId, deviceId, membershipHead, keyEpoch, keyId,
           opId, ctr, type, deps, salt }
okm    = HKDF(content key, salt, "op-key" || SHA-256(header), 44)
ct     = AES-256-GCM(key = okm[0..32], nonce = okm[32..44], aad = SHA-256(header))
sig    = Ed25519(device key, header || ct)
```

- The plaintext has up to 47 984 bytes. A random salt gives each operation its own key and
  nonce, so a restored copy of a device cannot repeat a nonce.
- A reader checks in this order: size and shape, scope, membership of the sender, signature, rights, epoch, revocation, own right to read, key, decryption, content.
- An unknown membership or a missing key makes the operation wait. An operation of a
  device that has been revoked goes to quarantine, unless a checkpoint covers it.
  Everything else that fails is refused with a code such as `op/signature`.
- `opId` with the device id removes duplicates, `ctr` grows per device and scope, and
  `deps` names operations that have to be applied earlier.

Nodes and other devices keep and pass on these operations and envelopes without being able
to read them.

## Personal data and snapshots

Contacts, settings, drafts, read marks, pins, bookmarks and playlists are operations in the
personal scope. `personal-registry.js` lists them and says which go to all devices and which
stay on one. For a new device another one can write a snapshot of the state, signed and
encrypted in the same way, in parts of 30 000 bytes.

## Conversations

Code: `conversation-record.js`, `direct-keys.js`.

A conversation starts with a signed `request` that names both accounts, and a signed `accept`
that contains the hash of the request. The node stores and delivers nothing for a conversation
without both. Blocking a contact ends the sending of new keys to them.

## Files

Code: `file-manifest.js`, `file-chunks.js`, `file-service.js`.

- A file is cut into chunks of 1 MiB by default, at most 16 MiB. Each has its own key, derived
  from the content key, the salt of the file, and the chunk's header.
- A chunk is named by the SHA-256 of its ciphertext, so anyone can check it and nobody learns
  the hash of the content.
- A manifest of up to 3 MiB, encrypted as well, lists the chunks with their plaintext hashes,
  the Merkle root, name, type and size of the picture.
- Nodes and devices with the permission keep copies. `file-retention.js` removes a copy only when
  others hold the file.

## Authorship in channels

Code: `authorship.js`, `authorship-rules.js`.

Records in channels are readable by the node and signed by the device that writes them. The
signature covers the fields that cannot change, for example author and chat of a message, with
the position in the membership. The view marks a record whose signature is missing or not valid.

## Pairing

Code: `pairing.js`, `pairing-session.js`, `pairing-keys.js`, `pairing-invitation.js`,
`application/domain/pairing.js`.

| Method      | What the managing device shows          | How the devices authenticate each other              |
| ----------- | --------------------------------------- | ---------------------------------------------------- |
| QR code     | Code with a secret of 128 bits          | The secret goes into the key derivation              |
| Link        | The same secret after `#`               | The same. Browsers do not send this part to a server |
| Short code  | Eight digits that only find the session | People compare eight other digits on both screens    |
| Fingerprint | The fingerprint of the device           | People compare it                                    |

1. The invitation names the account, the managing device, the origin, the rights and the history.
   It is valid for 5 minutes by default, at most 30, and for one use.
2. Both sides exchange descriptors, one-time X25519 keys and nonces. With a short code the joining
   device first commits to its values, so nobody in the middle can search for equal digits.
3. Both derive keys from the shared secret and the hash of the whole exchange, and prove with a MAC and
   a signature that they saw the same. Later messages are encrypted with these keys.
4. The managing device shows name, kind and fingerprint of the other one and the rights. A person
   approves there, and another approves on the joining device.
5. The joining device proves that it has the encryption key and signs its place in the chain. The
   managing device issues `admit` and sends membership and envelopes.

The node only passes messages of up to 16 KiB between the two, at most 64 in a session. Either side
can cancel; an interrupted pairing can be resumed by the same devices. If the joining device has its
own account, the person chooses `merge`, which brings its personal data as new operations, or
`replace`, which leaves that data unused on the device.

## Recovery

Code: `recovery.js`, `recovery-keys.js`, `recovery-apply.js`, `account-recovery.js`.

- A recovery code holds 32 random bytes in base32 with a checksum and the label `XXII-RC1`. Keys for
  signing and encryption are derived from it, and the membership contains their public part.
- `recover` takes the latest membership that the new device can find. It names the devices that stay,
  removes the others, raises `gen` and the epoch, and registers a new code.
- An archive of content keys, encrypted for the code, makes earlier data readable.
- Operations in quarantine can be shown to the person, who decides which to apply again. They become
  new operations that name the original.

## Password

Code: `session-rules.js`, `worker-session.js`.

A password of at least 8 characters gives, with PBKDF2-HMAC-SHA-256 and 600 000 iterations, the key that unlocks the private keys in the storage of the browser. After five wrong attempts each next one has to wait longer. While the application is locked it can receive encrypted data and cannot read,
sign or call. It locks on request, after the chosen idle time, after sleep and on a restart.
