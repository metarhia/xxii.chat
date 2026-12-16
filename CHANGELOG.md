# Changelog

## [Unreleased][unreleased]

To be released as 0.2.0. Changes since 0.1.74.

Breaking:

- Storage, identity and network formats are new. There is no migration: start
  a node with an empty `XXII_DATA` folder and clear the site data in browsers
- Contacts and direct conversations use account and device keys instead of a
  random peer ID

Accounts and devices:

- An account is a set of linked devices with their own keys. Link a device by
  QR code, link, code or text and compare the digits on both screens
- Device permissions, revocation, transfer of the managing device, recovery
  file and review of data held after a revocation
- Personal data (contacts, drafts, read marks, collections, settings) is
  synchronized between own devices in encrypted form
- Optional password protects local keys, the application locks after
  inactivity and sleep
- "Reset device" in settings

Chats:

- Direct conversations are encrypted end to end, with requests, blocking and
  delivery marks, through the node or directly between devices
- Select which chats and feeds of a node are kept on this device. Nodes can
  mirror chats of a parent node, devices can exchange them without a node
- Conflicts of concurrent edits can be reviewed, and editors see who else is
  editing a record
- Home screen with activity, shared `@name` and `!channel` forms, simpler
  navigation

Calls:

- Call participants and signaling are bound to signed-in devices
- Saved microphone and screen choices for call recordings

Recording, video and studio:

- Recordings, studio assets and shared videos are kept in globalstorage with
  integrity checks and are written by a storage worker
- Edited recordings keep the exact length: smart cuts encode only the edges
  and copy the rest. The cut table shows estimated sizes, waveforms are
  prepared in advance
- Save marked spans as separate recordings, select several recordings to
  attach or delete, picture layouts with a camera
- Full screen playback and controls over the video in chats
- A shared video asks another viewer again after a failed piece

Security and network:

- The key of a node is pinned. A changed key is refused until it is reviewed
- The application shows how each connection is protected and warns about a
  connection without encryption
- Encrypted files are named by the digest of the ciphertext
- A node keeps encrypted private data only with
  `XXII_PERSIST_PRIVATE_CIPHERTEXT=1`

Engineering:

- The Service Worker is the only owner of the browser storage, tabs use it
  over Metacom
- Server data is kept in globalstorage, with one owner thread in impress
- Final versions of impress, metacom and globalstorage, with browser bundles
  from the same commits

[unreleased]: https://github.com/metarhia/xxii.chat/commits/main
