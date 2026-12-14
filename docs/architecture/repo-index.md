# Repository index

One line for every tracked file or group of files, so that a person or an AI
agent finds the right place without reading the tree. Folder rules:
[project-structure.md](project-structure.md).

Mark **S**: the server loads this module too (`lib.shared.load()`), so it
must not use the DOM, `self` or `navigator`. Most modules have a `.d.ts`
beside them with the exact types; read it before the code.

## Root

| File                                                                         | Purpose                                                                                       |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `server.js`                                                                  | Start: read release assets, then Impress                                                      |
| `release-assets.js`                                                          | Hash the shell files and write the release list                                               |
| `package.json`, `package-lock.json`                                          | Dependencies; four libraries are pinned by commit                                             |
| `.npmrc`                                                                     | Allows Git dependencies of the root package                                                   |
| `eslint.config.js`, `prettier.config.js`, `.prettierignore`, `.editorconfig` | Style                                                                                         |
| `tsconfig.json`, `types/global.d.ts`                                         | Type check of `.d.ts` and shared types                                                        |
| `.github/workflows/test.yml`                                                 | Continuous integration                                                                        |
| `.gitignore`, `.gitattributes`                                               | Git                                                                                           |
| `README.md`                                                                  | Full description of behaviour                                                                 |
| `AGENTS.md`                                                                  | Rules for AI agents and people                                                                |
| `.agents/skills/`                                                            | Steps of frequent tasks: `add-api-method`, `run-tests`, `update-library`                      |
| `CLAUDE.md`, `GEMINI.md`, `.claude/skills`, `.cursor/skills`                 | References to the two above for tools that need them, no content                              |
| `docs/`, `specs/`                                                            | Documentation and specifications, see [docs](../README.md) and [specs](../../specs/README.md) |
| `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`                             | How to contribute, how to report a vulnerability, changes                                     |
| `LICENSE`                                                                    | MIT                                                                                           |

## Server: `application/`

| Path                                          | Purpose                                                                          |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `api/auth/`                                   | `session`, `challenge`, `authenticate`: sign-in                                  |
| `api/blob/`                                   | `have`, `list`, `remove`, `transfer`: encrypted file chunks                      |
| `api/call/`                                   | 14 methods of calls                                                              |
| `api/hosting/`                                | `catalogue`, `create`, `configure`, `select`, `grant`, `peer`                    |
| `api/ice/servers.js`                          | STUN and TURN servers with credentials                                           |
| `api/nodeinfo/describe.js`                    | What this node is                                                                |
| `api/nodepeer/admit.js`                       | Admission of a child node                                                        |
| `api/pairing/`                                | `create`, `join`, `exchange`, `confirm`, `status`, `cancel`                      |
| `api/presence/`                               | `announce`, `list`                                                               |
| `api/protected/`                              | Encrypted operations, envelopes, membership, conversations                       |
| `api/signal/`                                 | `send` between devices, `private` for contacts                                   |
| `api/stream/whip.js`                          | Relay of WHIP requests                                                           |
| `api/system/introspect.js`                    | Method lists for Metacom clients                                                 |
| `api/video/`                                  | `announce`, `signal`, `leave`: rooms of shared videos                            |
| `config/`                                     | Settings, see [docs/operations/configuration.md](../operations/configuration.md) |
| `db/globalstorage/start.js`                   | Open the server storage: schemas, rules, journal, parent node                    |
| `db/globalstorage/stop.js`                    | Close it                                                                         |
| `domain/auth.js`                              | Challenges, sessions, permissions of a connection                                |
| `domain/blobs.js`                             | Ciphertext of files: quota, transfer, removal                                    |
| `domain/call.js`                              | Calls: rules, roles, limits, recovery                                            |
| `domain/chain.js`                             | Membership histories known to the node                                           |
| `domain/conversation.js`                      | Signed requests and acceptance of direct conversations                           |
| `domain/files.js`                             | Files of channels; upload and download rights                                    |
| `domain/hosted-peer.js`                       | Approval of channel exchange between devices                                     |
| `domain/hosting.js`                           | Approved channels, operators, grants                                             |
| `domain/ice.js`                               | ICE server list from metaice                                                     |
| `domain/node-peer.js`                         | Parent and child nodes                                                           |
| `domain/pairing.js`                           | Pairing sessions                                                                 |
| `domain/presence.js`                          | Who is online; delivery of signals                                               |
| `domain/protected.js`                         | Encrypted operations: admission, quotas, pages, subscriptions                    |
| `domain/stream.js`                            | WHIP relay with address checks                                                   |
| `domain/video.js`                             | Rooms of shared videos                                                           |
| `domain/*.test.js`, `lib/limiter.test.js`     | Backend tests beside the code                                                    |
| `lib/limiter.js`                              | Rate limits                                                                      |
| `lib/shared.js`                               | Load a browser module on the server; coded refusals                              |
| `schemas/`                                    | Entity descriptions; not used, see `static/storage-schema.js`                    |
| `cert/default/`                               | Script for a self-signed certificate                                             |
| `bus/`, `doc/`, `resources/`, `test/`, `tmp/` | Empty folders that Impress expects                                               |

## Browser: `application/static/`

### Start, shell and application object

| File                  | Purpose                                                                              | S   |
| --------------------- | ------------------------------------------------------------------------------------ | --- |
| `index.html`          | Page of the chat; loads `bootstrap.js` on the first visit                            |     |
| `chat-shell.html`     | Page of the chat after the worker is installed; loads `app-shell.js` and `domain.js` |     |
| `watch.html`          | Page of a shared video; first visit                                                  |     |
| `watch-shell.html`    | Page of a shared video after the worker is installed                                 |     |
| `.404.html`           | Page for unknown addresses                                                           |     |
| `default.css`         | All styles of the application                                                        |     |
| `markdown.css`        | Styles of formatted messages                                                         |     |
| `manifest.json`       | Web app manifest; holds the displayed version                                        |     |
| `package.json`        | Marks the folder as ES modules for Node.js                                           |     |
| `favicon.ico`         | Icon                                                                                 |     |
| `favicon.png`         | Icon                                                                                 |     |
| `icon.svg`            | Icon of the installed app                                                            |     |
| `metarhia.png`        | Logo                                                                                 |     |
| `metarhia.svg`        | Logo                                                                                 |     |
| `bootstrap.js`        | Register the Service Worker, wait for it, reload; show a failed start                |     |
| `theme.js`            | Apply theme, text size and density before the first paint                            |     |
| `app-shell.js`        | Markup of the main screen made of custom elements                                    |     |
| `application.js`      | `Application`: connection to the worker, storage errors, units, start of the tab     |     |
| `domain.js`           | `app`, the main object of a tab: chats, messages, calls, navigation. 7 000 lines     |     |
| `domain-logical.js`   | Part of `app` for direct conversations and contact trust                             |     |
| `domain-sync.js`      | Part of `app` for data shared between devices: drafts, read marks                    |     |
| `protocol.js`         | Protocol version shared by browser and server                                        | S   |
| `release-contract.js` | Worker contract number, release file and channel names                               |     |

### Service Worker and storage ownership

| File                   | Purpose                                                                     | S   |
| ---------------------- | --------------------------------------------------------------------------- | --- |
| `worker.js`            | Service Worker entry: install a release, serve files, update, notifications |     |
| `worker-runtime.js`    | Compose the services of the worker and register its units                   |     |
| `worker-session.js`    | Lock, unlock, password change, inactivity and attempts                      |     |
| `session-client.js`    | Tab side of locking                                                         |     |
| `session-rules.js`     | Constants and key derivation of the lock                                    |     |
| `lock-screen.js`       | Lock screen                                                                 |     |
| `owner-lifecycle.js`   | Open storage, start services, close them in order, detect an old format     |     |
| `storage-owner.js`     | Choose the owning context and attach the tab's storage worker               |     |
| `storage-io-worker.js` | Dedicated worker that writes OPFS files for the owner                       |     |
| `storage-commands.js`  | Owner commands for recordings and binary writes                             |     |
| `storage-products.js`  | Create, read, change and list typed records                                 | S   |
| `storage-schema.js`    | Entity schemas of browser and node, record ids and references               | S   |
| `storage-retention.js` | Sweep of records past their time                                            | S   |
| `storage-usage.js`     | Used space by area, in words                                                |     |
| `query-pages.js`       | Walk a paged query; retry when storage is busy                              | S   |
| `binary-io.js`         | Drafts, reading and writing of binaries, streams between contexts           | S   |
| `local-attachments.js` | Unit `chatfiles`: attachments of channels                                   |     |
| `local-preferences.js` | Unit `localprefs`: settings of the installation                             |     |
| `preferences.js`       | Synchronous view of the settings in a tab                                   |     |
| `preference-keys.js`   | Storage keys of settings                                                    |     |
| `site-data.js`         | Remove all local data and tell the other tabs                               |     |
| `entity-map.js`        | Map of records with an index by entity                                      |     |
| `queue-lock.js`        | In-process queue with a limit                                               | S   |
| `hash.js`              | SHA-256 of blobs and text                                                   | S   |

### Conflicts and reservations

| File                     | Purpose                                           | S   |
| ------------------------ | ------------------------------------------------- | --- |
| `conflict-service.js`    | Unit `conflicts`                                  |     |
| `conflict-center.js`     | Open conflicts in a tab and their notices         |     |
| `conflict-dialog.js`     | Dialog to compare versions and choose             |     |
| `conflict-strategies.js` | Names, labels and keys of resolution strategies   |     |
| `reservation-service.js` | Unit `reservations`                               |     |
| `reservation-client.js`  | Hold a reservation while an editor is open; texts |     |
| `settings-conflicts.js`  | Settings page with conflicts and strategies       |     |

### Chat: screens and interaction

| File                    | Purpose                                                         | S   |
| ----------------------- | --------------------------------------------------------------- | --- |
| `chat.js`               | Limits, icons and helpers of messages and channels              | S   |
| `chat-sidebar.js`       | `<xxii-chat-sidebar>`: conversations, channels, contacts        |     |
| `chat-header.js`        | `<xxii-chat-header>`                                            |     |
| `chat-panel.js`         | `<xxii-chat-panel>`: side panel of a chat                       |     |
| `chat-timeline.js`      | `<xxii-chat-timeline>`: messages and their tools                |     |
| `chat-scroll.js`        | `<xxii-chat-scroll>`: scrolling, jump to new                    |     |
| `chat-composer.js`      | `<xxii-chat-composer>`: text, files, send key                   |     |
| `chat-thread.js`        | Threads of replies                                              |     |
| `chat-contacts.js`      | Contacts, invitation links, mentions                            |     |
| `chat-keys.js`          | Keyboard shortcuts of the chat                                  |     |
| `chat-media.js`         | Record voice messages and video notes                           |     |
| `chat-collections.js`   | Files, media and links of a chat as lists                       |     |
| `chat-projection.js`    | Live copy of hosted records in a tab                            |     |
| `replies.js`            | Thread roots and replies to me                                  |     |
| `voting.js`             | Polls                                                           |     |
| `contributions.js`      | Merge reactions and votes of one person from several devices    | S   |
| `names.js`              | `@name` and `!channel` forms                                    | S   |
| `sidebar-row.js`        | Button of a sidebar row                                         |     |
| `profile-row.js`        | `<xxii-profile-row>`: own name and connection state             |     |
| `pick-bar.js`           | `<xxii-pick-bar>`: actions for selected messages                |     |
| `contact-request.js`    | `<xxii-contact-request>`: accept, decline or block a request    |     |
| `timeline-cards.js`     | Cards of calls and recordings in the timeline                   |     |
| `dashboard.js`          | `<xxii-dashboard>`: home screen                                 |     |
| `screen-find.js`        | Find inside a screen                                            |     |
| `hidden.js`             | Hidden chats, feeds and contacts                                |     |
| `activity.js`           | Running long tasks with progress and cancel                     |     |
| `message-notice.js`     | When and how a message makes a notification                     |     |
| `notifications.js`      | System notifications in tab and worker                          |     |
| `emoji-palette.js`      | `<xxii-emoji-palette>`                                          |     |
| `overlay-components.js` | `<xxii-menu>`, `<xxii-lightbox>`, `<xxii-switcher>`             |     |
| `overlays.js`           | Press, long press and menu behaviour                            |     |
| `confirm-dialog.js`     | Question with two answers                                       |     |
| `collection-dialog.js`  | Dialog with a list                                              |     |
| `collections-screen.js` | `<xxii-collections-screen>`: saved, drafts, followed and others |     |
| `collections-store.js`  | Saved messages, followed threads and blocked people             |     |
| `toast.js`              | `<xxii-toast>`                                                  |     |
| `icons.js`              | SVG icons and menu buttons                                      |     |
| `avatar.js`             | Avatar, color and initials                                      |     |
| `view.js`               | Small DOM helpers, dates, sizes, plurals                        |     |
| `markdown.js`           | Parse message Markdown                                          |     |
| `markdown-view.js`      | Build DOM from parsed Markdown                                  |     |
| `syntax.js`             | Highlight code blocks                                           |     |
| `speech.js`             | Speech to text and text to speech of the browser                |     |
| `speech-controls.js`    | Controls for transcripts                                        |     |
| `files.js`              | Store and show attachments; work that blocks an update          |     |
| `preview-cache.js`      | Object URLs of image previews                                   |     |

### Settings

| File                        | Purpose                                      | S   |
| --------------------------- | -------------------------------------------- | --- |
| `settings.js`               | Controller of the settings screens           |     |
| `settings-screen.js`        | `<xxii-settings>`                            |     |
| `settings-nav.js`           | Navigation between pages                     |     |
| `settings-rows.js`          | Form rows: switch, select, range and others  |     |
| `settings-profile.js`       | Name, photo, account                         |     |
| `settings-appearance.js`    | Theme, text size, density                    |     |
| `settings-notifications.js` | Sounds and notifications                     |     |
| `settings-media.js`         | Camera, microphone, speaker                  |     |
| `settings-call-fields.js`   | Call fields used in two places               |     |
| `settings-recordings.js`    | Recording formats and folders                |     |
| `settings-streaming.js`     | Streaming destinations                       |     |
| `settings-devices.js`       | Linked devices                               |     |
| `settings-security.js`      | Password and lock                            |     |
| `settings-network.js`       | Node, ICE servers, protection of connections |     |
| `settings-storage.js`       | Used space and cleaning                      |     |
| `settings-shortcuts.js`     | List of shortcuts                            |     |
| `settings-about.js`         | Version, state, activity log                 |     |
| `settings-reset.js`         | Reset settings or personal data              |     |
| `app-settings.js`           | Values and defaults of application settings  |     |
| `appearance.js`             | Apply theme, size and density                |     |

### Account and devices

| File                         | Purpose                                                      | S   |
| ---------------------------- | ------------------------------------------------------------ | --- |
| `canonical.js`               | Canonical JSON, encodings, error helpers                     | S   |
| `suite.js`                   | Cryptographic suite: hash, Ed25519, X25519, AES-GCM, HKDF    | S   |
| `hpke.js`                    | HPKE base mode, RFC 9180                                     | S   |
| `ids.js`                     | Identifier formats and derivation                            | S   |
| `scopes.js`                  | Names of personal and direct scopes                          | S   |
| `permissions.js`             | Device permissions and presets                               | S   |
| `identity-records.js`        | Descriptor and genesis records                               | S   |
| `identity-storage.js`        | Key storage of the identity                                  |     |
| `identity.js`                | Unit `identity`                                              |     |
| `identity-client.js`         | Identity in a tab                                            |     |
| `membership.js`              | Membership events, replay, rules                             | S   |
| `membership-proof.js`        | Compact proof of membership                                  | S   |
| `membership-anchor.js`       | Signed anchors that shorten the chain                        | S   |
| `membership-cache.js`        | Verified memberships of other people                         | S   |
| `membership-store.js`        | Own chain with compare-and-set                               | S   |
| `membership-storage.js`      | Membership on GlobalStorage                                  |     |
| `membership-sync.js`         | Exchange of chains                                           |     |
| `membership-view.js`         | Membership for the interface                                 |     |
| `anchor-cadence.js`          | When to write an anchor                                      |     |
| `auth.js`                    | Sign-in: challenge, answer, proof, binding to the connection | S   |
| `authorship.js`              | Proof of authorship of a record                              |     |
| `authorship-rules.js`        | Who may write which field                                    | S   |
| `authorship-service.js`      | Unit `authorship`                                            |     |
| `certification.js`           | Which entries of a history are certified by other devices    |     |
| `node-trust.js`              | Pin and check the node's key                                 |     |
| `upstream-auth.js`           | Sign in to the node with time limits                         |     |
| `selected-upstream.js`       | Unit `uplink`: the selected node and its review              |     |
| `device-admin.js`            | Revoke a device and write checkpoints                        |     |
| `device-settings-service.js` | Unit `devices`                                               |     |
| `device-gc.js`               | Remove fields of devices that left                           |     |
| `admin-transfer.js`          | Give the managing role to another device                     |     |
| `leave-request.js`           | Signed request of a device to leave                          |     |
| `revocation.js`              | Classify operations after a revocation                       |     |
| `quarantine.js`              | Rules for held data                                          |     |
| `quarantine-store.js`        | Storage of held data                                         |     |
| `scope-recovery.js`          | Show and rewrite held changes                                |     |
| `recovery.js`                | Recovery package and account recovery                        |     |
| `recovery-keys.js`           | Keys and registration of the recovery secret                 |     |
| `recovery-apply.js`          | Apply held operations again after approval                   |     |
| `account-recovery.js`        | Restore an account from a package                            |     |
| `devices-controller.js`      | Linked devices screen: actions                               |     |
| `devices-view.js`            | Linked devices screen: texts and rows                        |     |
| `devices-events.js`          | Notices about changes of devices                             |     |
| `stale-notice.js`            | Notice after a long absence                                  |     |
| `pairing.js`                 | Pairing messages and limits                                  |     |
| `pairing-session.js`         | State machines of both sides                                 |     |
| `pairing-keys.js`            | Keys, comparison code, proofs                                |     |
| `pairing-invitation.js`      | Invitation formats: link, QR, code, text                     |     |
| `pairing-forward.js`         | Pairing through a device that is not the managing one        |     |
| `pairing-journal.js`         | Pairing that survives a restart                              |     |
| `pairing-relay.js`           | Pairing through the node                                     |     |
| `pairing-service.js`         | Unit `link`                                                  |     |
| `pairing-controller.js`      | Pairing screens: actions                                     |     |
| `pairing-dialog.js`          | `<xxii-pairing>`                                             |     |
| `pairing-view.js`            | Data of the pairing screens                                  |     |
| `pairing-review.js`          | Comparison and review screens                                |     |
| `pairing-text.js`            | Texts of pairing                                             |     |
| `pairing-link.js`            | Pairing link in the address                                  |     |
| `pairing-scan.js`            | Scan a QR code with the camera                               |     |
| `qr.js`                      | Encode and decode QR codes                                   |     |
| `qr-image.js`                | Find a QR code in a picture                                  |     |
| `enrollment-content.js`      | What a new device brings or gets                             |     |
| `enrollment-merge.js`        | Merge an existing installation into the account              |     |

### Encrypted data

| File                     | Purpose                                       | S   |
| ------------------------ | --------------------------------------------- | --- |
| `protected-operation.js` | Seal, sign, open an operation                 | S   |
| `operation-auth.js`      | Signatures of operations                      | S   |
| `key-envelopes.js`       | Scope keys for each device                    |     |
| `keyring.js`             | Scope keys by epoch                           |     |
| `direct-keys.js`         | Keys of a direct scope                        |     |
| `direct-key-service.js`  | Give and accept keys of direct scopes         |     |
| `personal-keys.js`       | Keys of the personal scope                    |     |
| `protected-log.js`       | Accept, order and hold operations             |     |
| `protected-journal.js`   | Local journal of operations                   |     |
| `protected-storage.js`   | Counters, keyring and queues on GlobalStorage |     |
| `protected-records.js`   | Read encrypted records                        |     |
| `protected-relay.js`     | Send and receive through the node             |     |
| `scope-store.js`         | Records of a scope made from operations       |     |
| `outbox.js`              | Operations that wait for delivery             |     |
| `checkpoint.js`          | Merkle checkpoint of a scope                  | S   |
| `checkpoint-sets.js`     | Entries covered by a checkpoint               |     |
| `checkpoint-cover.js`    | Whether checkpoints cover a set of entries    | S   |

### Direct conversations

| File                     | Purpose                              | S   |
| ------------------------ | ------------------------------------ | --- |
| `direct-chat.js`         | Direct conversations in a tab        |     |
| `direct-service.js`      | Unit `direct`                        |     |
| `direct-session.js`      | One open conversation                |     |
| `direct-delivery.js`     | Delivery marks of messages           |     |
| `direct-watermarks.js`   | What each device has received        |     |
| `conversation-record.js` | Signed request and acceptance        | S   |
| `contact-identity.js`    | Devices and verification of contacts |     |
| `pair.js`                | Ids of a pair of accounts            | S   |

### Data of the account

| File                   | Purpose                                     | S   |
| ---------------------- | ------------------------------------------- | --- |
| `personal-service.js`  | Unit `personal`                             |     |
| `personal-hub.js`      | Personal data in a tab                      |     |
| `personal-state.js`    | State of the collections                    |     |
| `personal-registry.js` | What synchronizes and what stays local      |     |
| `personal-rules.js`    | Validation of personal records              |     |
| `personal-merge.js`    | Merge rules of each collection              |     |
| `personal-policy.js`   | Operations for a reset                      |     |
| `personal-local.js`    | Unsent changes over the stored state        |     |
| `personal-snapshot.js` | Snapshot for a new device                   |     |
| `personal-sync.js`     | Exchange with the node                      |     |
| `personal-peers.js`    | Exchange with own devices                   |     |
| `personal-mesh.js`     | Tell the worker which devices are reachable |     |
| `drafts-merge.js`      | Merge drafts of several devices             |     |

### Encrypted files

| File                          | Purpose                                        | S   |
| ----------------------------- | ---------------------------------------------- | --- |
| `file-service.js`             | Unit `protectedfiles`                          |     |
| `file-client.js`              | Protected files in a tab                       |     |
| `file-manifest.js`            | Manifest format and checks                     | S   |
| `file-chunks.js`              | Encrypt, check, decrypt chunks                 |     |
| `file-catalog.js`             | List of files and chunks                       |     |
| `file-operation.js`           | Operation that publishes a file                |     |
| `file-ingest.js`              | Add a file                                     |     |
| `file-upload.js`              | Upload with retries                            |     |
| `file-fetch.js`               | Download from several sources                  |     |
| `file-sources.js`             | Node and mesh as sources                       |     |
| `file-relay.js`               | Ciphertext store of the node                   |     |
| `file-stream.js`              | Read and write a file as a stream              |     |
| `file-playback.js`            | Serve a protected file to the page with ranges |     |
| `file-retention.js`           | What may be removed, and when                  |     |
| `file-settings.js`            | Modes and limits                               |     |
| `file-recordings.js`          | Publish recordings to own devices              |     |
| `protected-file-bodies.js`    | Encrypted bodies on this device                |     |
| `protected-file-cache.js`     | Cache of clear parts                           |     |
| `protected-file-links.js`     | Unit `peerfiles`: give ciphertext to peers     |     |
| `protected-file-manifests.js` | Manifests on this device                       |     |

### Channels

| File                      | Purpose                                             | S   |
| ------------------------- | --------------------------------------------------- | --- |
| `hosted-service.js`       | Units `hosted` and `hosting`: selection of channels |     |
| `hosted-records.js`       | Read, write and create channel records              |     |
| `hosted-sync.js`          | Entities and rules of the exchange with the node    | S   |
| `hosted-catalogue.js`     | List of channels to choose from                     |     |
| `hosted-profile-photo.js` | Public profile photo                                | S   |
| `hosted-peer-store.js`    | Unit `hostedpeerstore`: exchange with peers         |     |
| `hosted-peer-link.js`     | Channel exchange on a mesh link                     |     |
| `hosted-peer-files.js`    | Files of channels between peers                     |     |

### Connections between browsers

| File                      | Purpose                                        | S   |
| ------------------------- | ---------------------------------------------- | --- |
| `mesh.js`                 | Links between devices: create, limit, retry    |     |
| `mesh-rules.js`           | What a peer may send                           |     |
| `mesh-mirror.js`          | Show the mesh state in tabs that do not run it |     |
| `mesh-notes.js`           | Safe description of a link for the interface   |     |
| `peer-session.js`         | Device credential in a Metacom session         |     |
| `peer-transfer.js`        | Read binaries of a peer: rules                 |     |
| `peer-transfer-link.js`   | The same: streams                              |     |
| `peer-file-link.js`       | Protected files on a mesh link                 |     |
| `known-signaling.js`      | Unit `peersignal`: contact on another node     |     |
| `ice.js`                  | ICE servers: cache, own list                   |     |
| `transport-protection.js` | Words and levels of protection                 |     |
| `protection-board.js`     | Protection of all open connections             |     |
| `protection-notice.js`    | `<xxii-protection>`                            |     |

### Calls

| File                  | Purpose                                        | S   |
| --------------------- | ---------------------------------------------- | --- |
| `call.js`             | Call session: signaling, links, slots, restart |     |
| `stage.js`            | Call in a tab: join, leave, actions, ring      |     |
| `call-view.js`        | Call screen                                    |     |
| `call-stage-view.js`  | Area with tiles                                |     |
| `call-grid.js`        | Tiles in the document                          |     |
| `call-layout.js`      | Tile geometry of the call screen               |     |
| `call-tile.js`        | One tile                                       |     |
| `call-tile-menu.js`   | Menu of a tile                                 |     |
| `call-controls.js`    | Buttons of a call                              |     |
| `call-side.js`        | Side bar of a call                             |     |
| `call-people.js`      | List of participants                           |     |
| `call-lobby.js`       | Waiting for admission                          |     |
| `call-knocks.js`      | Requests for admission                         |     |
| `call-hands.js`       | Raised hands and reactions                     |     |
| `call-keys.js`        | Shortcuts and push to talk                     |     |
| `call-prejoin.js`     | Check devices before joining                   |     |
| `call-preferences.js` | Remembered choices and tones                   |     |
| `call-settings.js`    | Call settings and toasts                       |     |
| `call-record.js`      | Recording of a call; media demands             |     |
| `call-relay.js`       | Media through another participant: streams     |     |
| `relay-logic.js`      | The same: rules and limits                     |     |
| `relay-unit.js`       | The same: messages                             |     |
| `call-stats.js`       | Connection bars and figures                    |     |
| `call-status.js`      | `<xxii-call-status>`: announcements            |     |
| `call-volume.js`      | Volume of each participant                     |     |
| `known-call.js`       | Call with a contact on another node            |     |
| `incoming-call.js`    | Incoming call window                           |     |
| `mini-call.js`        | Small call window inside the app               |     |
| `pip-call.js`         | Picture in picture                             |     |
| `members.js`          | Participants and their live tracks             |     |
| `media.js`            | Capture, codecs, bandwidth, active speaker     |     |
| `view-hints.js`       | Size of visible tiles for the senders          |     |
| `ringtone.js`         | Sounds                                         |     |
| `device-preview.js`   | Preview of camera and level of the microphone  |     |
| `mirror.js`           | Mirrored camera track                          |     |
| `mirror-worker.js`    | Worker of the mirror                           |     |

### Recording and program

| File                    | Purpose                                           | S   |
| ----------------------- | ------------------------------------------------- | --- |
| `capture.js`            | Recording without a call                          |     |
| `capture-panel.js`      | Panel of a recording without a call               |     |
| `record-panel.js`       | Panel of program fields                           |     |
| `recorder.js`           | MediaRecorder, formats, queue of writes           |     |
| `recording-session.js`  | One recording: compositor, mixer, recorder, files |     |
| `compositor.js`         | Draw the program on a canvas                      |     |
| `layout.js`             | Geometry of program layouts                       |     |
| `mixer.js`              | Mix of sounds                                     |     |
| `clock.js`              | Frame clock that does not stop in hidden tabs     |     |
| `clock-worker.js`       | Worker of the clock                               |     |
| `recording-store.js`    | Unit `recordingstore`                             |     |
| `recording-client.js`   | Recordings in a tab                               |     |
| `recording-route.js`    | Serve a recording with ranges                     |     |
| `recording-files.js`    | Names, types, limits of recordings                |     |
| `recording-links.js`    | Links of recordings to calls and messages         |     |
| `recording-export.js`   | Save as, export to a folder                       |     |
| `recordings.js`         | List, labels and measurement of recordings        |     |
| `recordings-screen.js`  | `<xxii-recordings-screen>`                        |     |
| `recordings-library.js` | List of recordings in the screen                  |     |

### Recording editor

| File                           | Purpose                        | S   |
| ------------------------------ | ------------------------------ | --- |
| `recording-editor.js`          | Editor                         |     |
| `recording-editor-view.js`     | Markup of the editor           |     |
| `recording-edit-logic.js`      | Cuts, parts, undo              |     |
| `recording-edit-media.js`      | Play parts                     |     |
| `recording-timeline.js`        | Timeline                       |     |
| `recording-edit-save.js`       | Choose how to save             |     |
| `recording-edit-codec.js`      | Save by decoding and encoding  |     |
| `recording-edit-demux.js`      | Read samples of a file         |     |
| `recording-edit-mux.js`        | Write MP4 and WebM             |     |
| `recording-edit-render.js`     | Render in real time            |     |
| `recording-remux.js`           | Copy without encoding          |     |
| `recording-remux-client.js`    | The same: start of the worker  |     |
| `recording-remux-worker.js`    | The same: worker               |     |
| `recording-remux-mp4.js`       | MP4 index and tracks           |     |
| `recording-remux-webm.js`      | WebM index and elements        |     |
| `recording-smart-cut.js`       | Encode only the edges of a cut |     |
| `recording-mp4.js`             | MP4 boxes                      |     |
| `recording-mp4-audio.js`       | Audio samples of MP4           |     |
| `recording-mp4-fragments.js`   | Fragmented MP4                 |     |
| `recording-webm.js`            | WebM elements and duration     |     |
| `recording-webm-audio.js`      | Audio samples of WebM          |     |
| `recording-audio-reader.js`    | Read audio for the waveform    |     |
| `recording-audio-cache.js`     | Saved waveforms                |     |
| `recording-waveform-worker.js` | Worker of the waveform         |     |
| `video-edit-options.js`        | Crop, speed, size, quality     |     |
| `video-edit-silence.js`        | Find silence                   |     |

### Studio and streaming

| File                | Purpose                             | S   |
| ------------------- | ----------------------------------- | --- |
| `studio.js`         | Scenes, clips, music, titles on air |     |
| `studio-view.js`    | Stage list                          |     |
| `studio-panel.js`   | Studio panel                        |     |
| `studio-layout.js`  | Values and rules of scenes          |     |
| `studio-assets.js`  | Types and addresses of assets       |     |
| `studio-storage.js` | Studio data in a tab                |     |
| `studio-store.js`   | Unit `studiostore`                  |     |
| `studio-clip.js`    | Play a clip                         |     |
| `stream-panel.js`   | Destinations panel                  |     |
| `streaming.js`      | Send the program to destinations    |     |
| `whip.js`           | WHIP client and destinations        |     |

### Shared video

| File                    | Purpose                                | S   |
| ----------------------- | -------------------------------------- | --- |
| `watch.js`              | `<xxii-watch>`: page of a shared video |     |
| `watch-library.js`      | Watch later, history, playlists        |     |
| `video-library.js`      | Import of video files                  |     |
| `video-share.js`        | Share recordings as video              |     |
| `video-share-dialog.js` | `<xxii-video-share>`                   |     |
| `video-preview.js`      | `<xxii-video-preview>`                 |     |
| `video-metadata.js`     | Title, chapters, captions              |     |
| `video-pieces.js`       | Manifest, pieces, proofs               |     |
| `video-swarm.js`        | Exchange of pieces between viewers     |     |
| `video-range.js`        | Answer range requests                  |     |
| `video-store.js`        | Unit `videostore`                      |     |

### Generated bundles

| File               | Purpose                                      | S   |
| ------------------ | -------------------------------------------- | --- |
| `globalstorage.js` | Browser bundle of GlobalStorage. Do not edit | S   |
| `metacom.js`       | Browser bundle of Metacom. Do not edit       |     |
| `metautil.js`      | Browser bundle of metautil. Do not edit      |     |

`surfaces.d.ts` has only types: shapes passed between screens and `app`.

## Tests: `test/`

Names ending in `-logic.js` run in Node.js without a browser, most others in
Chrome. The suite of each file is in `test/run.js`.

- **Runner and helpers**: `fakes`, `harness`, `recording-edit-fixture`, `run`.
- **Start, storage, lock**: `components`, `contract-rpc`, `lock-browser`, `preview-cache`, `query-pages-logic`, `session-client-logic`, `site-data-logic`, `site-data`, `startup`, `storage-domain-logic`, `storage-owner-logic`, `storage-retention-logic`, `storage-schema-logic`, `storage-service-logic`, `storage-unsupported-logic`, `storage-usage-logic`, `worker-session-logic`.
- **Account, devices, pairing**: `anchors-wiring-logic`, `auth-logic`, `authorship-logic`, `canonical-logic`, `contact-identity-logic`, `device-keys-logic`, `device-quarantine-logic`, `device-revocation-logic`, `device-settings-logic`, `devices-view-logic`, `enrollment-merge-logic`, `hpke-logic`, `identity-browser`, `identity-logic`, `identity-reset-logic`, `identity-service-logic`, `identity-storage-logic`, `link-notes-logic`, `linked-devices`, `membership-anchor-logic`, `membership-logic`, `membership-persistence`, `membership-store`, `membership-sync-logic`, `membership-transfer`, `operation-auth-logic`, `pair-logic`, `pairing-browser`, `pairing-invitation-logic`, `pairing-link-logic`, `pairing-logic`, `pairing-relay-logic`, `pairing-security`, `pairing-service-logic`, `pairing-text-logic`, `qr-logic`, `recovery-logic`, `recovery-transport`, `revocation-wiring-logic`.
- **Encrypted data and direct chats**: `conversation-record-logic`, `direct-block-logic`, `direct-chat-logic`, `direct-keys-logic`, `direct-receipts-logic`, `direct-service-logic`, `domain-sync-logic`, `keyring-logic`, `outbox-logic`, `personal-browser`, `personal-devices-browser`, `personal-gaps-logic`, `personal-hub-logic`, `personal-keys-logic`, `personal-merge-logic`, `personal-mesh-logic`, `personal-peers-logic`, `personal-registry-logic`, `personal-service-logic`, `personal-snapshot-logic`, `personal-state-browser`, `personal-state-logic`, `personal-sync-logic`, `protected-journal-logic`, `protected-log-logic`, `protected-operation-logic`, `protected-storage-logic`, `settings-sync-logic`.
- **Encrypted files and transfers**: `blobs-list-logic`, `file-blobs-logic`, `file-manifest-logic`, `file-mesh-logic`, `file-modes-logic`, `file-operation-logic`, `file-playback-logic`, `file-recordings-logic`, `file-relay-logic`, `file-retain-logic`, `file-retention-logic`, `file-service-logic`, `file-stream-logic`, `file-transfer-logic`, `multi-device-files`.
- **Channels, nodes, conflicts**: `conflict-center-logic`, `conflict-dialog`, `conflict-recovery-logic`, `conflict-service-logic`, `contributions-logic`, `hosted-peer-logic`, `hosted-selection`, `known-signaling-logic`, `local-preferences-logic`, `node-link-logic`, `node-pin-logic`, `node-pin`, `node-session`, `node-switch`, `reservation-indicator`, `reservation-service-logic`, `stale-alert`, `stale-announcer-logic`, `stale-notice-logic`, `upstream-auth-logic`.
- **Connections**: `ice`, `mesh-auth`, `mesh-follower`, `mesh-mirror-logic`, `mesh-notes-logic`, `mesh-protection`, `mesh-rules-logic`, `peer-session-logic`, `protection-board-logic`, `protection-notice`, `relay-logic`, `transport-protection-logic`.
- **Calls**: `activity-logic`, `call-bandwidth`, `call-controls`, `call-hands-logic`, `call-host`, `call-keys-logic`, `call-keys`, `call-layout`, `call-layouts`, `call-link`, `call-media`, `call-mirror`, `call-notifications`, `call-phone`, `call-relay`, `call-ring`, `call-scenarios`, `call-session`, `call-settings`, `call-speaker`, `call-stats`, `call-tiles`, `call-turn`, `call-volume`, `calls`, `layout-zones`, `layout`, `media-capture`, `media-policy`, `mirror-logic`, `mirror`.
- **Chat screens**: `app-settings-logic`, `browser`, `chat-actions`, `chat-collections-logic`, `chat-markdown`, `chat-records`, `chat-replies`, `chat-video-collections`, `hidden-logic`, `markdown`, `menu`, `multi-device-chat`, `notifications-logic`, `notifications-settings`, `replies`, `search`, `settings`, `sidebar-actions`.
- **Recording, editor**: `capture-logic`, `capture`, `compositor-hidden`, `compositor-logic`, `compositor`, `mixer`, `recorder`, `recording-edit-codec`, `recording-edit-logic`, `recording-edit-render`, `recording-editor`, `recording-export-logic`, `recording-export`, `recording-hidden`, `recording-hints`, `recording-links`, `recording-logic`, `recording-remux`, `recording-repair`, `recording-route`, `recording-smart-cut`, `recording`, `recordings-library`, `recordings-logic`, `recordings-screen`, `video-edit-logic`, `video-editor`.
- **Studio, streaming, video**: `stream`, `studio-layout`, `studio-stage`, `studio-store-logic`, `studio`, `video-swarm-logic`, `video-swarm`, `video-transfer-logic`, `whip-logic`.

| Fixtures                                                       | Purpose                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------- |
| `test/fixtures/multi-device/*.json`                            | Fixed vectors of every format; a change of format breaks them |
| `test/fixtures/multi-device/generate*.js`                      | Scripts that write them                                       |
| `test/fixtures/multi-device/*-kit.js`, `*-build.js`            | Ready accounts, devices, files for tests                      |
| `test/fixtures/storage.js`, `rtc-mock.js`, `hosted-channel.js` | Storage in memory, WebRTC, a channel                          |

## Keep this index complete

```sh
git ls-files 'application/static/*.js' | xargs -n1 basename | while read f
do grep -q "\`$f\`" docs/architecture/repo-index.md || echo "missing: $f"; done
```
