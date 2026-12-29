# Changelog

## [Unreleased][unreleased]

To be released as 0.2.0. Changes since 0.1.74.

### Breaking changes in 0.2.0

- Start the node with an empty `XXII_DATA` directory and clear the site's
  data in each browser. This applies to both 0.1.74 and prerelease builds
  of 0.2.0. Storage, identity and network formats have changed. There is
  no migration. Contacts now use account ids.
- Upgrade the built-in TURN relay and its credential issuer together.
  The new username includes the lifetime. Browsers need fresh credentials.
- Set `XXII_NODE_ADMINS` to the account ids of the node administrators.
  Only the device that manages an administrator's account can decide
  requests for service.
- Remove overrides for `config/scale.js`, `sid`, `regenerate`, `persistent`
  and `limits` in `config/sessions.js` and `size` in `config/cache.js`.
  Impress rejects those settings.

### Accounts and devices

- Link a device by QR code, link, code or text. Compare the digits on
  both screens and choose a full device to read and send messages or a
  storage device to keep encrypted copies.
- Manage devices, transfer control of the account and set up recovery
  in Settings. A recovery code opens earlier history. If the node is
  unreachable, use the backup file to review which devices to keep.
- Protect the keys on this device with a password and lock the app after
  inactivity or sleep. Checking the lock status keeps the idle time you
  just chose. **Reset device** lets you start over.
- After **Clear all data**, open chat tabs start with a fresh service
  worker even when one tab takes longer to reload.
- Your devices share an encrypted copy of your profile, photo, contacts,
  drafts, collections, settings, shared recordings and chat keys. A new
  device downloads the current items. You can review conflicting changes
  in Settings.
- If a settings reset is refused, you see **Could not reset settings**
  and keep your preferences.

### Contacts and direct chats

- **Invite contact** makes a single-use link and QR code valid for seven
  days. People on different nodes can add each other without moving
  accounts. You can withdraw invitations, cancel requests or block a
  contact. Removal stays private and keeps the chat history. Your earlier
  links stop working for that person. Invite them again or use a valid
  link they sent you, including one from their new server. A block stays
  until its owner lifts it.
- If a cancellation crosses an acceptance, the chat shows the person
  who accepted that the answer is unconfirmed. Either person can invite
  again, even when one node has no record of the contact.
- Direct messages are encrypted end to end. Devices can deliver messages
  and files directly while the nodes keep copies for offline devices.
  Both first messages open even if each person started the chat at once.
- A contact on another node joins as a guest of that conversation. Each
  node keeps its own copy. Messages show delivery to each node and retry
  independently after a break. Read positions follow the account.
- Full devices keep the whole direct history for offline reading and
  search, including messages sent before linking or recovery. **Storage**
  shows progress and lets you retry after freeing space.

### Chats, groups and feeds

- The home screen shows activity. Browse open chats and feeds in the node
  catalogue and follow them on all your devices. Opening a collection,
  recording or settings leaves the chat underneath unread.
- When creating a chat, choose who can enter and whether the node can
  read it. These choices are permanent. In a feed only owners and admins
  publish and delete posts. You can delete a post from its card or the
  open article. Readers can still open the comments on a deleted post.
- Groups have owners, admins, members and readers. Closed groups support
  up to 1,000 accounts. Every invitation needs your acceptance, including
  one from a contact. After leaving, you can keep or delete your copy.
- Owners and admins can moderate open chats, feeds, ordinary groups and
  their comments. Node administrators can moderate open chats from their
  managing device. **Undo** cancels a pending deletion.
- Jump to a quote, pin or search result and load older messages on demand.
  Pins, saved messages and followed threads open in pages. Names carry a
  short account mark where two people use the same name.
- The outbox keeps messages across restarts. You can continue writing
  during a file upload, see why a message is waiting and retry or cancel
  a failed send. Interrupted file transfers resume from confirmed parts.
- Deleting a message or feed post while the tab awaits confirmation
  cancels the send if possible. Otherwise it queues the deletion with
  the usual **Undo** option.

### Calls, recordings and video

- The signed `end` entry of a call carries an array of participant names.
  Commas in a name stay on one label. This requires worker contract 11.
  The single string used in earlier prerelease builds is unsupported.
- If you cancel a voice message before the browser grants microphone
  access, the app releases the microphone as soon as access arrives.
- Direct calls ring across nodes. Answering on one device stops the other
  rings. If both people call at once they join the same call. Reconnecting
  refreshes the list of active calls. **Force relay** requires TURN for
  calls.
- Recordings remember microphone and screen choices. The editor shows
  waveforms and estimated sizes, copies unchanged footage and encodes
  only cut edges. Save marked sections separately or select several
  recordings to attach or delete.
- Review a recording in the composer before publishing. **Share video**
  creates a link after the upload finishes. Linked devices can copy and
  withdraw it. An account can have up to 512 active links.
- A link on a public node works without an account. A private node
  requires an accepted account. The player verifies video parts from the
  node and other viewers. **Force relay** uses the node alone.
- Watch in full screen, keep playlists and resume from your saved
  position. **Keep a copy** works offline after the download finishes,
  even for guests. A partial download can be resumed or removed.
- A device removed from an account, and every device of an account whose
  access is withdrawn, loses the TURN relay at once and after a restart.

### Languages

- Choose the interface language in Settings, Appearance. There are 26
  languages, and **System** follows the browser. Arabic, Hebrew and
  Persian are laid out right to left. Dates, numbers and sizes follow
  the language.

### Nodes and storage

- `XXII_NODE_ACCESS` defaults to `private`. On a public node signed-in
  accounts can read open chats and feeds before acceptance. An account
  whose service is withdrawn can download its data for 30 days.
- Set `XXII_TRUSTED_PROXIES` to the reverse proxies that supply client
  addresses. The node limits requests by account or address.
- Devices remember each node's key and check the signed history of its
  five-minute periods. **Node history** reports conflicting records and
  restored storage. After you confirm a restored history, the device
  compares its copy and resends its own missing entries.
- The node stores data in GlobalStorage. In the browser the Service
  Worker owns the database and the connection to the node. Tabs share
  them over Metacom. Idle tabs can apply a ready update after open
  sharing dialogs close.

[unreleased]: https://github.com/metarhia/xxii.chat/commits/main
