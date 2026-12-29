# Repository index

One line for every tracked file or group of files, so that a person or an AI
agent finds the right place without reading the tree. Folder rules:
[project-structure.md](project-structure.md).

Mark **S**: the server loads this module too (`lib.shared.load()`), so it
must not use the DOM, `self` or `navigator`. Read the matching `.d.ts` first
when a module has one.

## Root

| File                                                                         | Purpose                                                                                       |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `server.js`                                                                  | Start: read release assets, then Impress                                                      |
| `release-assets.js`                                                          | Hash the shell files and return the release descriptor                                        |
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

| Path                                          | Purpose                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| `api/account/`                                | `append`, `read`, `subscribe`, `challenge`, `recover-read`: account lists           |
| `api/auth/`                                   | Sign-in, guest evidence and session state                                           |
| `api/blob/`                                   | `transfer`, `copy`: files of entries                                                |
| `api/call/`                                   | 14 methods of calls                                                                 |
| `api/chats/`                                  | Lists of chats: append, read, heads, keys, pins, members, files, marks, catalogue   |
| `api/files/`                                  | `link`, `links`, `unlink`, `linked`: links to files                                 |
| `api/ice/servers.js`                          | STUN and TURN servers with credentials                                              |
| `api/admission/`                              | `state`, `request`, `list`, `accept`, `refuse`, `withdraw`                          |
| `api/nodeinfo/describe.js`                    | Sign the node description for the device session                                    |
| `api/pairing/`                                | `create`, `join`, `exchange`, `confirm`, `status`, `cancel`                         |
| `api/periods/`                                | Hashes of periods: state, path, proofs, key, restarts, clock, checks                |
| `api/personal/`                               | `index`, `read`: the personal list of the account                                   |
| `api/presence/`                               | `announce`, `list`                                                                  |
| `api/protected/`                              | Contact invitations, introductions and direct conversation policies                 |
| `api/signal/`                                 | `send` between devices that share a scope                                           |
| `api/stream/whip.js`                          | Relay of WHIP requests                                                              |
| `api/system/introspect.js`                    | Method lists for Metacom clients                                                    |
| `api/video/`                                  | `announce`, `signal`, `leave`: rooms of a file whose viewers share it               |
| `config/`                                     | Settings, see [docs/operations/configuration.md](../operations/configuration.md)    |
| `db/globalstorage/start.js`                   | Open storage, set up node identity, signed periods and file transfers               |
| `db/globalstorage/stop.js`                    | Close it                                                                            |
| `domain/admission.js`                         | Whom the node serves: guard of every call, requests, decisions                      |
| `domain/auth.js`                              | Challenges, sessions, permissions of a connection                                   |
| `domain/catalogue.js`                         | Open chats the node shows: `chats/catalogue`, `chats/list`                          |
| `domain/blobs.js`                             | Files of entries: one store by digest, refs, staging, copy, transfer, freeing       |
| `domain/call.js`                              | Calls: rules, roles, limits, recovery                                               |
| `domain/accounts.js`                          | Served account lists and separate verified evidence for foreign accounts            |
| `domain/guests.js`, `config/guests.js`        | Guest admission, access to one direct chat, session limits and rates                |
| `domain/chats.js`                             | Lists of chats: rights, founding, checks of entries, states, reading, events, sweep |
| `domain/conversation.js`                      | Invitations, signed requests, acceptances and policies of direct conversations      |
| `domain/links.js`                             | Links to files of the personal list; reading by token                               |
| `domain/ice.js`                               | ICE server list from metaice, revocation of TURN credentials                        |
| `domain/pairing.js`                           | Pairing sessions                                                                    |
| `domain/periods.js`                           | Hashes of periods: reading, events, clock, admin keys, the stepwise check           |
| `domain/personal.js`                          | The personal list: rules, index of names, erasure after checkpoints                 |
| `domain/presence.js`                          | Who is online in a shared scope; delivery of signals                                |
| `domain/stream.js`                            | WHIP relay with address checks                                                      |
| `domain/video.js`                             | Rooms of a file: who may read it now joins, by link or open chat                    |
| `domain/*.test.js`, `lib/*.test.js`           | Backend tests beside the code                                                       |
| `lib/limiter.js`                              | Rate limits; drops passed windows from a full table                                 |
| `lib/shared.js`                               | Browser modules on the server; coded refusals; safe emit; address for limits        |
| `lib/signal.js`                               | Shape and bounds of a relayed RTC frame: presence, video rooms                      |
| `schemas/`                                    | Name and types of the database for Impress. Entities: `static/storage-schema.js`    |
| `cert/default/`                               | Script for a self-signed certificate                                                |
| `bus/`, `doc/`, `resources/`, `test/`, `tmp/` | Empty folders that Impress expects                                                  |

For a guest, `domain.guests.access(client, method, chat, sessionId?)`
returns `{ userId, deviceId, peer, sessionId, signal, record }` or `null`.
Use the full method name and direct chat scope. Repeat the check with the
original session id after waits, inside queues, on each range and before
events. The signal aborts when the session ends. Admission charges the
rate once. The handler checks ownership of the operation or endpoint.

## Browser: `application/static/`

### Start, shell and application object

| File                  | Purpose                                                                          | S   |
| --------------------- | -------------------------------------------------------------------------------- | --- |
| `index.html`          | Page of the chat; loads `bootstrap.js` on the first visit                        |     |
| `chat-shell.html`     | Page of the chat after the worker is installed; loads `boot.js` then `domain.js` |     |
| `watch.html`          | Page of a shared video; first visit                                              |     |
| `watch-shell.html`    | Page of a shared video after the worker is installed                             |     |
| `.404.html`           | Page for unknown addresses                                                       |     |
| `default.css`         | All styles of the application                                                    |     |
| `markdown.css`        | Styles of formatted messages                                                     |     |
| `manifest.json`       | Web app manifest; holds the displayed version                                    |     |
| `package.json`        | Marks the folder as ES modules for Node.js                                       |     |
| `favicon.ico`         | Icon                                                                             |     |
| `favicon.png`         | Icon                                                                             |     |
| `icon.svg`            | Icon of the installed app                                                        |     |
| `metarhia.png`        | Logo                                                                             |     |
| `metarhia.svg`        | Logo                                                                             |     |
| `bootstrap.js`        | Register the Service Worker, wait for it, reload; show and log a failed start    |     |
| `theme.js`            | Apply theme, text size, density, language and direction before paint             |     |
| `app-shell.js`        | Markup of the main screen made of custom elements                                |     |
| `application.js`      | `Application`: connection to the worker, storage errors, units, start of the tab |     |
| `domain.js`           | `app`, the main object of a tab: chats, messages, calls, navigation              |     |
| `domain-logical.js`   | Part of `app` for direct conversations and contact trust                         |     |
| `domain-sync.js`      | Part of `app` for data shared between devices: drafts, read marks                |     |
| `protocol.js`         | Protocol version shared by browser and server                                    | S   |
| `release-contract.js` | Worker contract number, release file and channel names                           |     |
| `release-download.js` | Download and verify release files with an idle timeout                           |     |

### Service Worker and storage ownership

| File                   | Purpose                                                                                | S   |
| ---------------------- | -------------------------------------------------------------------------------------- | --- |
| `worker.js`            | Service Worker entry: install a release, serve files, update, notifications            |     |
| `worker-runtime.js`    | Compose the services of the worker and register its units                              |     |
| `chat-entry.js`        | Format of entries: seal, sign, open and check                                          | S   |
| `chat-lists.js`        | Unit `chat` for sending, reading and following list heads                              |     |
| `chat-history.js`      | Background loading of direct copies, saved cursors and progress                        |     |
| `chat-order.js`        | Direct time index, positions of mentions and replies, profile references               |     |
| `chat-past.js`         | Index of superseded reactions and votes for erasure and restore                        | S   |
| `direct-key-index.js`  | Current direct keys by account key numbers and commit                                  |     |
| `direct-pages.js`      | Direct windows, searchable text and consecutive verified positions                     |     |
| `direct-changes.js`    | Direct changes held and selected on devices and in tabs                                |     |
| `chat-pages.js`        | Entries fetched in pages, stored, learned; windows, pins, search, files                |     |
| `chat-verify.js`       | Keys of a chat and verification of entries: signatures, revoked devices                |     |
| `chat-roster.js`       | Roster of a chat as the device verified it: founding, leaders and `about`              |     |
| `chat-profiles.js`     | Pictures of authors by their `profile` entries; the own one written before a message   |     |
| `chat-following.js`    | The node's catalogue as verified here; followed open chats read after each sign-in     |     |
| `chat-requests.js`     | What the worker reads of a group before acceptance                                     |     |
| `chat-changes.js`      | States of targets: edits, deletions, pins, held changes, due erasures                  |     |
| `chat-heads.js`        | Local heads: summaries, read marks, mentions, replies, heads of the node               |     |
| `chat-outbox.js`       | Operations that wait for the node, sealed once, in order; entries linked devices offer |     |
| `chat-delivery.js`     | Guest writes, missing entries and the newest read mark on the contact's node           |     |
| `chat-states.js`       | Effects of entries on their targets and roles of groups, node and device               | S   |
| `periods-api.d.ts`     | Node unit `periods`: shapes of methods and events                                      |     |
| `node-history.js`      | Unit `nodehistory`: the newest record of each node, findings, checks                   |     |
| `worker-session.js`    | Lock, unlock, password change, inactivity and attempts                                 |     |
| `session-client.js`    | Tab side of locking                                                                    |     |
| `session-rules.js`     | Constants and key derivation of the lock                                               |     |
| `lock-screen.js`       | Lock screen                                                                            |     |
| `owner-lifecycle.js`   | Open storage, start services, close them in order, detect an old format                |     |
| `storage-owner.js`     | Choose the owning context and attach the tab's storage worker                          |     |
| `storage-io-worker.js` | Dedicated worker that writes OPFS files for the owner                                  |     |
| `storage-commands.js`  | Owner commands for recordings and binary writes                                        |     |
| `storage-products.js`  | Create, read, change, delete, evict and list typed records                             | S   |
| `storage-schema.js`    | Entity schemas of browser and node, record ids and references                          | S   |
| `storage-retention.js` | Sweep of records past their time                                                       | S   |
| `storage-usage.js`     | Used space by area, in words                                                           |     |
| `query-pages.js`       | Walk a paged query; retry when storage is busy                                         | S   |
| `binary-io.js`         | Drafts, reading and writing of binaries, streams between contexts                      |     |
| `local-preferences.js` | Unit `localprefs`: settings of the installation                                        |     |
| `preferences.js`       | Synchronous view of the settings in a tab                                              |     |
| `preference-keys.js`   | Storage keys of settings                                                               |     |
| `site-data.js`         | Remove all local data and tell the other tabs                                          |     |
| `entity-map.js`        | Map of records with an index by entity                                                 |     |
| `queue-lock.js`        | In-process queue with a limit                                                          |     |
| `rerunner.js`          | One run at a time and one more if asked meanwhile, also after a failure                |     |
| `hash.js`              | SHA-256 of blobs and text                                                              | S   |

### Conflicts

| File                     | Purpose                                         | S   |
| ------------------------ | ----------------------------------------------- | --- |
| `conflict-service.js`    | Unit `conflicts`                                |     |
| `conflict-center.js`     | Open conflicts in a tab and their notices       |     |
| `conflict-dialog.js`     | Dialog to compare versions and choose           |     |
| `conflict-strategies.js` | Names, labels and keys of resolution strategies |     |
| `settings-conflicts.js`  | Settings page with conflicts and strategies     |     |

### Chat: screens and interaction

| File                    | Purpose                                                            | S   |
| ----------------------- | ------------------------------------------------------------------ | --- |
| `chat.js`               | Limits, icons and helpers of messages and channels                 |     |
| `chat-sidebar.js`       | `<xxii-chat-sidebar>`: contacts, channels, groups                  |     |
| `chat-header.js`        | `<xxii-chat-header>`                                               |     |
| `chat-panel.js`         | `<xxii-chat-panel>`: side panel of a chat                          |     |
| `chat-timeline.js`      | `<xxii-chat-timeline>`: messages and their tools                   |     |
| `chat-scroll.js`        | `<xxii-chat-scroll>`: scrolling, jump to new                       |     |
| `chat-composer.js`      | `<xxii-chat-composer>`: text, files, send key                      |     |
| `chat-thread.js`        | Threads of replies                                                 |     |
| `chat-draft.js`         | Draft of a chat: text, mentions, files, quote                      |     |
| `chat-contacts.js`      | Contacts, invitation links, mentions                               |     |
| `chat-keys.js`          | Keyboard shortcuts of the chat                                     |     |
| `chat-media.js`         | Record voice messages and video notes                              |     |
| `chat-speech.js`        | Reading aloud, dictation, transcripts of voice notes in a draft    |     |
| `own-profile.js`        | Own picture and the pictures of authors in a chat                  |     |
| `author-pictures.js`    | Newest `profile` picture of each author, asked per list            |     |
| `profile-jpeg.js`       | Check of a profile picture: JPEG of 128 × 128, at most 64 KiB      |     |
| `chat-catalogue.js`     | Open chats the node lists, following them                          |     |
| `chat-collections.js`   | Files, media and links of a chat as lists                          |     |
| `chat-groups.js`        | Chats, groups and feeds: founding, following, members, requests    |     |
| `chat-window.js`        | Loaded part of a chat: pages, changes folded onto messages         |     |
| `replies.js`            | Thread roots and their replies                                     |     |
| `voting.js`             | Polls                                                              |     |
| `contributions.js`      | Merge reactions and votes of one person from several devices       |     |
| `names.js`              | `@name` and `!channel` forms, marks for names two accounts share   |     |
| `sidebar-row.js`        | Button of a sidebar row                                            |     |
| `profile-row.js`        | `<xxii-profile-row>`: own name and connection state                |     |
| `pick-bar.js`           | `<xxii-pick-bar>`: actions for selected messages                   |     |
| `contact-request.js`    | `<xxii-contact-request>`: requests, readers, removed members       |     |
| `access-notice.js`      | `<xxii-access-notice>`: the node has not accepted the account      |     |
| `recovery-notice.js`    | `<xxii-recovery-notice>`: a lone full device without recovery      |     |
| `recovery-reminder.js`  | Remember deferrals and wake the notice when one expires            |     |
| `delivery.js`           | Delivery notes of messages, file progress of sending and download  |     |
| `access.js`             | Access to the node: state, request, decisions                      |     |
| `timeline-cards.js`     | Cards of calls and recordings in the timeline                      |     |
| `dashboard.js`          | `<xxii-dashboard>`: home screen                                    |     |
| `screen-find.js`        | Find inside a screen                                               |     |
| `hidden.js`             | Hidden chats, feeds and contacts                                   |     |
| `activity.js`           | Running long tasks with progress and cancel                        |     |
| `message-notice.js`     | When and how a message makes a notification                        |     |
| `notifications.js`      | System notifications in tab and worker                             |     |
| `emoji-palette.js`      | `<xxii-emoji-palette>`                                             |     |
| `overlay-components.js` | `<xxii-menu>`, `<xxii-lightbox>`, `<xxii-switcher>`                |     |
| `overlays.js`           | Press, long press and menu behaviour                               |     |
| `confirm-dialog.js`     | Question with two answers                                          |     |
| `collection-dialog.js`  | Dialog with a list                                                 |     |
| `collections-screen.js` | `<xxii-collections-screen>`: saved, drafts, followed and others    |     |
| `collections-store.js`  | Saved messages, followed threads and blocked people                |     |
| `toast.js`              | `<xxii-toast>`                                                     |     |
| `icons.js`              | SVG icons and menu buttons                                         |     |
| `avatar.js`             | Avatar, color and initials                                         |     |
| `view.js`               | Small DOM helpers, dates, sizes                                    |     |
| `locale.js`             | Texts, language matching, `Intl` formats                           |     |
| `locale-view.js`        | Fill `data-t` attributes and build sentences from nodes            |     |
| `coded-error.js`        | Errors with a code and their displayed text                        |     |
| `locale-en.js`          | English catalogue                                                  |     |
| `locale-<tag>.js`       | Catalogue of one interface language                                |     |
| `locale-boot.js`        | Load the tab language and set `lang` and `dir`                     |     |
| `boot.js`               | Load the language, then the chat or watch module                   |     |
| `locale-worker.js`      | Set the language of the Service Worker and load its texts          |     |
| `worker-texts.js`       | Texts the Service Worker builds itself, by language                |     |
| `startup.js`            | Start, watch and 404 page texts                                    |     |
| `startup-texts.js`      | Texts of the start pages, by language                              |     |
| `markdown.js`           | Parse message Markdown                                             |     |
| `markdown-view.js`      | Build DOM from parsed Markdown                                     |     |
| `syntax.js`             | Highlight code blocks                                              |     |
| `speech.js`             | Speech of the browser, on the device unless the service is allowed |     |
| `speech-controls.js`    | Controls for transcripts                                           |     |
| `files.js`              | Store and show attachments; work that blocks an update             |     |
| `preview-cache.js`      | URLs of image previews, SVG as a `data:` URL                       |     |

### Settings

| File                        | Purpose                                      | S   |
| --------------------------- | -------------------------------------------- | --- |
| `settings.js`               | Controller of the settings screens           |     |
| `settings-screen.js`        | `<xxii-settings>`                            |     |
| `settings-nav.js`           | Navigation between pages                     |     |
| `settings-rows.js`          | Form rows: switch, select, range and others  |     |
| `settings-profile.js`       | Name, photo, account                         |     |
| `settings-appearance.js`    | Theme, text size, density, language          |     |
| `settings-notifications.js` | Sounds and notifications                     |     |
| `settings-media.js`         | Camera, microphone, speaker                  |     |
| `settings-call-fields.js`   | Call fields used in two places               |     |
| `settings-recordings.js`    | Recording formats and folders                |     |
| `settings-streaming.js`     | Streaming destinations                       |     |
| `settings-devices.js`       | Linked devices                               |     |
| `settings-access.js`        | Node access: Person ID, request, accounts    |     |
| `settings-periods.js`       | Node history: record, findings, node clock   |     |
| `settings-security.js`      | Password and lock                            |     |
| `settings-network.js`       | Node, ICE servers, protection of connections |     |
| `settings-storage.js`       | Used space and cleaning                      |     |
| `settings-shortcuts.js`     | List of shortcuts                            |     |
| `settings-about.js`         | Version, state, activity log                 |     |
| `settings-reset.js`         | Reset settings or personal data              |     |
| `device-actions.js`         | Version check, clearing, resets, own ICE     |     |
| `app-settings.js`           | Values and defaults of application settings  |     |
| `appearance.js`             | Apply theme, size and density                |     |

### Account and devices

| File                         | Purpose                                                              | S   |
| ---------------------------- | -------------------------------------------------------------------- | --- |
| `canonical.js`               | Canonical JSON, encodings, error helpers                             | S   |
| `suite.js`                   | Cryptographic suite: hash, Ed25519, X25519, AES-GCM, HKDF            | S   |
| `hpke.js`                    | HPKE base mode, RFC 9180                                             | S   |
| `ids.js`                     | Identifier formats and derivation, link tokens and their hashes      | S   |
| `scopes.js`                  | Names of personal and direct scopes                                  | S   |
| `identity-records.js`        | Signed descriptors of devices and their neutral names                | S   |
| `identity-storage.js`        | Key storage of the identity                                          |     |
| `identity.js`                | Unit `identity`                                                      |     |
| `identity-client.js`         | Identity in a tab                                                    |     |
| `account-list.js`            | Account list: events, replay, rules, device proof of possession      | S   |
| `account-keys.js`            | Account keys and their seals                                         | S   |
| `account-seeds.js`           | Open the account keys this device can read                           |     |
| `account-store.js`           | Own account list with the periods of the node                        |     |
| `account-storage.js`         | Own account list on GlobalStorage                                    |     |
| `account-sync.js`            | Read and append the own list on the node; other lists; recovery read |     |
| `account-writer.js`          | Events of the managing device: add, remove, handover, recovery       |     |
| `account-view.js`            | Account list for the interface                                       |     |
| `account-cache.js`           | Checked lists of other accounts                                      |     |
| `account-states.js`          | Kept states of other accounts                                        |     |
| `list-accounts.js`           | Other accounts checked for a chat; own account key pairs by number   |     |
| `auth.js`                    | Sign-in: challenge, answer, proof, binding to the connection         | S   |
| `node-trust.js`              | Pin and check the node's key and the storage it runs                 |     |
| `upstream-auth.js`           | Sign in to the node with time limits                                 |     |
| `selected-upstream.js`       | Unit `uplink`: the selected node and its review                      |     |
| `device-settings-service.js` | Unit `devices`                                                       |     |
| `device-gc.js`               | Remove fields of devices that left                                   |     |
| `leave-request.js`           | Signed request of a device to leave                                  |     |
| `recovery.js`                | Recovery package and account recovery                                |     |
| `recovery-keys.js`           | Keys and registration of the recovery secret                         |     |
| `account-recovery.js`        | Backup of the account list; recover through the node or a backup     |     |
| `devices-controller.js`      | Linked devices screen: actions                                       |     |
| `devices-view.js`            | Linked devices screen: texts and rows                                |     |
| `devices-events.js`          | Notices about changes of devices                                     |     |
| `stale-notice.js`            | Notice after a long absence                                          |     |
| `pairing.js`                 | Pairing messages and limits                                          |     |
| `pairing-session.js`         | State machines of both sides; checks of the admission on the node    |     |
| `pairing-keys.js`            | Keys, comparison code, proofs                                        |     |
| `pairing-invitation.js`      | Invitation formats: link, QR, code, text                             |     |
| `pairing-forward.js`         | Pairing through a device that is not the managing one                |     |
| `pairing-journal.js`         | Approval and admission of a joining device across a restart          |     |
| `pairing-relay.js`           | Pairing through the node                                             |     |
| `pairing-service.js`         | Unit `link`                                                          |     |
| `pairing-controller.js`      | Pairing screens: actions                                             |     |
| `pairing-dialog.js`          | `<xxii-pairing>`                                                     |     |
| `pairing-view.js`            | Data of the pairing screens                                          |     |
| `pairing-review.js`          | Comparison and review screens                                        |     |
| `pairing-text.js`            | Texts of pairing                                                     |     |
| `pairing-link.js`            | Pairing link in the address                                          |     |
| `pairing-scan.js`            | Scan a QR code with the camera                                       |     |
| `qr.js`                      | Encode and decode QR codes                                           |     |
| `qr-image.js`                | Find a QR code in a picture                                          |     |
| `enrollment-content.js`      | What a new device brings or gets                                     |     |
| `enrollment-merge.js`        | Merge an existing installation into the account                      |     |

### Encrypted data

| File                   | Purpose                                               | S   |
| ---------------------- | ----------------------------------------------------- | --- |
| `operation-auth.js`    | Signatures of operations                              | S   |
| `list-keys.js`         | A chat key sealed to each member account              | S   |
| `list-key-chain.js`    | When a chat needs a new key; keys per chat            |     |
| `protected-storage.js` | State of direct conversations on GlobalStorage        |     |
| `protected-records.js` | Namespace of opened personal records                  |     |
| `protected-relay.js`   | Conversation requests and events on the selected node |     |

### Direct conversations

| File                     | Purpose                                                                   | S   |
| ------------------------ | ------------------------------------------------------------------------- | --- |
| `direct-service.js`      | Unit `direct` for invitations, requests, acceptance, removal and blocking |     |
| `contact-invitation.js`  | Contact token, expiry and HTTPS invitation link                           |     |
| `invitation-qr.js`       | QR encoding for long invitations                                          |     |
| `contact-nodes.js`       | Verify the contact's node, send account events and sign in as a guest     |     |
| `conversation-record.js` | Signed requests, acceptances and policies                                 | S   |
| `node-home.js`           | Node origins and signed home fields                                       | S   |
| `contact-identity.js`    | Devices and verification of contacts                                      |     |
| `pair.js`                | Ids of a pair of accounts                                                 | S   |

### Data of the account

| File                   | Purpose                                             | S   |
| ---------------------- | --------------------------------------------------- | --- |
| `personal-list.js`     | Personal entries and verification of the live index | S   |
| `personal-sync.js`     | Unit `personal`: list copy, outbox and values       |     |
| `personal-hub.js`      | Personal data in a tab                              |     |
| `personal-state.js`    | State of the collections                            |     |
| `personal-registry.js` | What synchronizes and what stays local              |     |
| `personal-merge.js`    | Merge rules of each collection                      |     |
| `personal-policy.js`   | Operations for a reset                              |     |
| `personal-local.js`    | Unsent changes over the stored state                |     |
| `personal-mesh.js`     | Wire the mesh tab to the worker units               |     |

### Encrypted files

| File                      | Purpose                                             | S   |
| ------------------------- | --------------------------------------------------- | --- |
| `local-attachments.js`    | Store and read local attachments through the worker |     |
| `file-service.js`         | Unit `protectedfiles`: files of chats, cache        |     |
| `file-client.js`          | Hand a file over in a tab                           |     |
| `file-manifest.js`        | Manifest format, file keys and checks               |     |
| `file-chunks.js`          | Chunks sealed with the file key, by hash            |     |
| `file-details.js`         | Name, type, poster, chapters: a blob of its own     |     |
| `file-catalog.js`         | Opened manifests and the chunk index                |     |
| `file-sources.js`         | Cache, devices or viewers, node: one request        |     |
| `file-swarm.js`           | Chunks of one file between its viewers              |     |
| `file-swarm-link.js`      | WebRTC links in the group watching one file         |     |
| `file-links.js`           | Watch addresses and links by token                  |     |
| `file-watch.js`           | Worker: watch page ranges and blobs by its link     |     |
| `file-viewer.js`          | Watch page: manifest, key, swarm, plain chunks      |     |
| `file-shares.js`          | Worker: links of own files, withdrawals waiting     |     |
| `file-share-dialog.js`    | Dialog: make, copy and withdraw links               |     |
| `node-blobs.js`           | Blobs on the own node: transfer and copy            |     |
| `file-stream.js`          | Read a file by ranges                               |     |
| `file-playback.js`        | Serve a file of a chat to the page with ranges      |     |
| `file-retention.js`       | Eviction of the cache by last use                   |     |
| `file-settings.js`        | Modes and the cache limit                           |     |
| `file-recordings.js`      | Publish recordings to own devices                   |     |
| `protected-file-links.js` | Unit `peerfiles`: give files of an entry            |     |
| `file-rights.js`          | Which linked account may get files of an entry      |     |

### Connections between browsers

| File                      | Purpose                                                                   | S   |
| ------------------------- | ------------------------------------------------------------------------- | --- |
| `mesh.js`                 | Links between devices: scopes, create, limit, retry                       |     |
| `mesh-routes.js`          | Bind guest signals and call events to the requesting tab                  |     |
| `mesh-rules.js`           | Which devices to link, under which scope; who may read what               |     |
| `chat-peers.js`           | Unit `peerchat`: pending entries and direct receipts between participants |     |
| `mesh-mirror.js`          | Show the mesh state in tabs that do not run it                            |     |
| `mesh-notes.js`           | Safe description of a link for the interface                              |     |
| `peer-session.js`         | Check a peer in a Metacom session                                         |     |
| `device-credential.js`    | Credential of a device of an account for one scope                        |     |
| `peer-transfer.js`        | Read binaries of a peer: rules                                            |     |
| `peer-transfer-link.js`   | The same: streams                                                         |     |
| `peer-file-link.js`       | Protected files on a mesh link                                            |     |
| `ice.js`                  | ICE servers: cache, own list                                              |     |
| `transport-protection.js` | Words and levels of protection                                            |     |
| `protection-board.js`     | Protection of all open connections                                        |     |
| `protection-notice.js`    | `<xxii-protection>`                                                       |     |

### Calls

| File                  | Purpose                                                        | S   |
| --------------------- | -------------------------------------------------------------- | --- |
| `call.js`             | Call session: signaling, links, slots, restart                 |     |
| `stage.js`            | Call in a tab: join, leave, actions, ring                      |     |
| `call-view.js`        | Call screen                                                    |     |
| `call-stage-view.js`  | Area with tiles                                                |     |
| `call-grid.js`        | Tiles in the document                                          |     |
| `call-layout.js`      | Tile geometry of the call screen                               |     |
| `call-tile.js`        | One tile                                                       |     |
| `call-tile-menu.js`   | Menu of a tile                                                 |     |
| `call-controls.js`    | Buttons of a call                                              |     |
| `call-side.js`        | Side bar of a call                                             |     |
| `call-people.js`      | List of participants                                           |     |
| `call-lobby.js`       | Waiting for admission                                          |     |
| `call-knocks.js`      | Requests for admission                                         |     |
| `call-hands.js`       | Raised hands and reactions                                     |     |
| `call-keys.js`        | Shortcuts and push to talk                                     |     |
| `call-prejoin.js`     | Check devices before joining                                   |     |
| `call-preferences.js` | Remembered choices and tones                                   |     |
| `call-settings.js`    | Call settings and toasts                                       |     |
| `call-record.js`      | Recording of a call; media demands                             |     |
| `call-guest.js`       | Handle call events from the contact's node                     |     |
| `call-relay.js`       | Media through another participant: streams                     |     |
| `relay-logic.js`      | The same: rules and limits                                     |     |
| `relay-unit.js`       | Load an RPC unit and check that its connection still serves it |     |
| `call-stats.js`       | Connection bars and figures                                    |     |
| `call-status.js`      | `<xxii-call-status>`: announcements                            |     |
| `call-volume.js`      | Volume of each participant                                     |     |
| `live-calls.js`       | Calls going on now; reload after a reconnect                   |     |
| `call-book.js`        | Own call: peak, names, its card and end                        |     |
| `call-card.js`        | Call and recording labels, actions and links in a chat         |     |
| `incoming-call.js`    | Incoming call window                                           |     |
| `mini-call.js`        | Small call window inside the app                               |     |
| `pip-call.js`         | Picture in picture                                             |     |
| `members.js`          | Participants and their live tracks                             |     |
| `media.js`            | Capture, codecs, bandwidth, active speaker                     |     |
| `view-hints.js`       | Size of visible tiles for the senders                          |     |
| `ringtone.js`         | Sounds                                                         |     |
| `device-preview.js`   | Preview of camera and level of the microphone                  |     |
| `mirror.js`           | Mirrored camera track                                          |     |
| `mirror-worker.js`    | Worker of the mirror                                           |     |

### Recording and program

| File                      | Purpose                                           | S   |
| ------------------------- | ------------------------------------------------- | --- |
| `capture.js`              | Solo recording with no hand or call panels        |     |
| `capture-panel.js`        | Panel of a recording without a call               |     |
| `record-panel.js`         | Panel of program fields                           |     |
| `recorder.js`             | MediaRecorder, formats, queue of writes           |     |
| `recording-sound-fill.js` | Sound of a recording on an even clock             |     |
| `steady-sound.js`         | Holes in live sound, for a recording and a stream |     |
| `recording-session.js`    | One recording: compositor, mixer, recorder, files |     |
| `compositor.js`           | Draw the program on a canvas                      |     |
| `layout.js`               | Geometry of program layouts                       |     |
| `mixer.js`                | Mix of sounds                                     |     |
| `clock.js`                | Frame clock that does not stop in hidden tabs     |     |
| `clock-worker.js`         | Worker of the clock                               |     |
| `recording-store.js`      | Unit `recordingstore`                             |     |
| `recording-client.js`     | Recordings in a tab                               |     |
| `recording-route.js`      | Serve a recording with ranges                     |     |
| `recording-files.js`      | Names, types, limits of recordings                |     |
| `recording-links.js`      | Links of recordings to calls and messages         |     |
| `recording-export.js`     | Save as, export to a folder                       |     |
| `recordings.js`           | List, labels and measurement of recordings        |     |
| `recordings-screen.js`    | `<xxii-recordings-screen>`                        |     |
| `recordings-library.js`   | List of recordings in the screen                  |     |

### Recording editor

| File                           | Purpose                              | S   |
| ------------------------------ | ------------------------------------ | --- |
| `recording-editor.js`          | Editor                               |     |
| `recording-editor-view.js`     | Markup of the editor                 |     |
| `recording-edit-logic.js`      | Cuts, parts, undo                    |     |
| `recording-edit-media.js`      | Play parts                           |     |
| `recording-timeline.js`        | Timeline                             |     |
| `recording-edit-save.js`       | Choose how to save                   |     |
| `recording-edit-codec.js`      | Save by decoding and encoding        |     |
| `recording-edit-demux.js`      | Read samples of a file               |     |
| `recording-edit-mux.js`        | Write MP4 and WebM                   |     |
| `recording-edit-render.js`     | Render in real time                  |     |
| `recording-remux.js`           | Copy without encoding                |     |
| `recording-remux-client.js`    | The same: start of the worker        |     |
| `recording-remux-worker.js`    | The same: worker                     |     |
| `recording-remux-mp4.js`       | MP4 index and tracks                 |     |
| `recording-remux-webm.js`      | WebM index and elements              |     |
| `recording-smart-cut.js`       | Encode only the edges of a cut       |     |
| `recording-sound-cut.js`       | Choose sound packets of a cut        |     |
| `recording-resample.js`        | Change the rate or length of samples |     |
| `recording-tempo.js`           | Play samples at a changed speed      |     |
| `recording-mp4.js`             | MP4 boxes                            |     |
| `recording-mp4-audio.js`       | Audio samples of MP4                 |     |
| `recording-mp4-fragments.js`   | Fragmented MP4                       |     |
| `recording-webm.js`            | WebM elements and duration           |     |
| `recording-webm-audio.js`      | Audio samples of WebM                |     |
| `recording-audio-reader.js`    | Read audio for the waveform          |     |
| `recording-audio-cache.js`     | Saved waveforms                      |     |
| `recording-waveform-worker.js` | Worker of the waveform               |     |
| `video-edit-options.js`        | Crop, speed, size, quality           |     |
| `video-edit-silence.js`        | Find silence                         |     |

### Studio and streaming

| File                   | Purpose                             | S   |
| ---------------------- | ----------------------------------- | --- |
| `studio.js`            | Scenes, clips, music, titles on air |     |
| `studio-view.js`       | Stage list                          |     |
| `studio-panel.js`      | Studio panel                        |     |
| `studio-layout.js`     | Values and rules of scenes          |     |
| `studio-assets.js`     | Types and addresses of assets       |     |
| `studio-storage.js`    | Studio data in a tab                |     |
| `studio-store.js`      | Unit `studiostore`                  |     |
| `studio-clip.js`       | Play a clip                         |     |
| `stream-panel.js`      | Destinations panel                  |     |
| `streaming.js`         | Send the program to destinations    |     |
| `whip.js`              | WHIP client and destinations        |     |
| `live-sound.js`        | Fill holes in the sound of a stream |     |
| `live-sound-worker.js` | The same: worker                    |     |

### Shared video

| File                | Purpose                                | S   |
| ------------------- | -------------------------------------- | --- |
| `watch.js`          | `<xxii-watch>`: page of a shared video |     |
| `watch-library.js`  | Watch later, history, playlists        |     |
| `video-library.js`  | Import of video files                  |     |
| `video-metadata.js` | Title, chapters, captions              |     |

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
- **Start, storage, lock**: `components`, `contract-rpc`, `lock-browser`, `preview-cache`, `query-pages-logic`, `rerunner-logic`, `session-client-logic`, `site-data-logic`, `site-data`, `startup`, `storage-domain-logic`, `storage-owner-logic`, `storage-retention-logic`, `storage-schema-logic`, `storage-unsupported-logic`, `storage-usage-logic`, `worker-return`, `worker-session-logic`.
- **Account, devices, pairing**: `account-cache-logic`, `account-keys-logic`, `account-list-logic`, `account-persistence`, `account-store-logic`, `account-writer-logic`, `auth-logic`, `canonical-logic`, `contact-identity-logic`, `device-keys-logic`, `device-settings-logic`, `devices-view-logic`, `enrollment-merge-logic`, `hpke-logic`, `identity-browser`, `identity-logic`, `identity-reset-logic`, `identity-service-logic`, `identity-storage-logic`, `link-notes-logic`, `linked-devices`, `pair-logic`, `pairing-browser`, `pairing-invitation-logic`, `pairing-link-logic`, `pairing-logic`, `pairing-relay-logic`, `pairing-security`, `pairing-service-logic`, `pairing-text-logic`, `qr-logic`, `recovery-logic`, `recovery-transport`.
- **Lists and history**: `chat-delivery-logic`, `chat-entry-logic`, `chat-lists-logic`, `chat-outbox-logic`, `chat-peers-logic`, `chat-scope-logic`, `chat-states-logic`, `list-accounts-logic`, `list-delivery-logic`, `list-delivery-node`, `list-entry-logic`, `node-history-logic`, `node-history-node`, `period-clock`, `personal-sync-node`.
- **Admission and two nodes**: `admission-browser`, `contact-invitation-logic`, `contact-nodes-logic`, `two-node-files`, `two-nodes-browser`.
- **Encrypted data and direct chats**: `conversation-record-logic`, `direct-renewal-logic`, `domain-sync-logic`, `list-key-chain-logic`, `list-keys-logic`, `personal-devices-browser`, `personal-files-logic`, `personal-hub-logic`, `personal-list-logic`, `personal-merge-logic`, `personal-mesh-logic`, `personal-registry-logic`, `personal-state-browser`, `personal-state-logic`, `protected-storage-logic`, `settings-sync-logic`.
- **Encrypted files and transfers**: `file-manifest-logic`, `file-mesh-logic`, `file-modes-logic`, `file-playback-logic`, `file-recordings-logic`, `file-retention-logic`, `file-rights-logic`, `file-service-logic`, `file-sources-logic`, `file-swarm-logic`, `file-swarm-link-logic`, `file-links-logic`, `file-watch-logic`, `file-shares-logic`, `file-stream-logic`, `multi-device-files`, `node-blobs-logic`.
- **Channels, nodes, conflicts**: `conflict-center-logic`, `conflict-dialog`, `conflict-recovery-logic`, `conflict-service-logic`, `contributions-logic`, `local-preferences-logic`, `node-link-logic`, `node-pin-logic`, `node-pin`, `node-session`, `node-switch`, `stale-alert`, `stale-announcer-logic`, `stale-notice-logic`, `upstream-auth-logic`.
- **Connections**: `ice`, `mesh-auth`, `mesh-follower`, `mesh-mirror-logic`, `mesh-notes-logic`, `mesh-protection`, `mesh-rules-logic`, `peer-file-link-logic`, `peer-session-logic`, `protection-board-logic`, `protection-notice`, `relay-logic`, `transport-protection-logic`.
- **Calls**: `activity-logic`, `call-bandwidth`, `call-controls`, `call-hands-logic`, `call-host`, `call-keys-logic`, `call-keys`, `call-layout`, `call-layouts`, `call-link`, `call-media`, `call-mirror`, `call-notifications`, `call-phone`, `call-relay`, `call-ring`, `call-scenarios`, `call-session`, `call-settings`, `call-speaker`, `call-stats`, `call-tiles`, `call-turn`, `call-volume`, `calls`, `layout-zones`, `layout`, `media-capture`, `media-policy`, `mirror-logic`, `mirror`, `turn-revocation`.
- **Chat screens**: `app-settings-logic`, `browser`, `chat-actions`, `chat-collections-logic`, `chat-delivery-node`, `chat-groups-browser`, `chat-groups-logic`, `chat-groups-node`, `chat-markdown`, `chat-replies`, `chat-threads-logic`, `chat-history-logic`, `chat-video-collections`, `chat-window-logic`, `delivery-logic`, `hidden-logic`, `languages`, `locale-logic`, `markdown`, `menu`, `multi-device-chat`, `notifications-logic`, `notifications-settings`, `replies`, `search`, `settings`, `sidebar-actions`, `speech-logic`.
- **Recording, editor**: `capture-logic`, `capture`, `compositor-hidden`, `compositor-logic`, `compositor`, `mixer`, `recorder`, `recording-aac`, `recording-edit-codec`, `recording-edit-logic`, `recording-edit-render`, `recording-editor`, `recording-export-logic`, `recording-export`, `recording-hidden`, `recording-hints`, `recording-links`, `recording-logic`, `recording-remux`, `recording-repair`, `recording-route`, `recording-smart-cut`, `recording-sound-cut`, `recording-sound-fill`, `recording-tempo`, `recording`, `recordings-library`, `recordings-logic`, `recordings-screen`, `video-edit-logic`, `video-editor`.
- **Studio and streaming**: `live-sound`, `live-sound-logic`, `stream`, `streaming-logic`, `studio-layout`, `studio-stage`, `studio-store-logic`, `studio`, `whip-logic`.

| Fixtures                                               | Purpose                                                     |
| ------------------------------------------------------ | ----------------------------------------------------------- |
| `test/fixtures/multi-device/*.json`                    | Fixed examples of signed and hashed formats                 |
| `test/fixtures/tones.aac`                              | Five tones in AAC for the editor                            |
| `test/fixtures/multi-device/generate*.js`              | Scripts that write them                                     |
| `test/fixtures/multi-device/*-kit.js`, `*-build.js`    | Ready accounts, devices, files for tests                    |
| `test/fixtures/storage.js`, `rtc-mock.js`              | Storage in memory, WebRTC                                   |
| `test/fixtures/two-nodes.js`                           | Build a guest pair and serve test nodes over HTTPS          |
| `test/fixtures/node-clock.js`, `node-clock-preload.js` | Advance the test node's clock                               |
| `test/fixtures/chat-node.js`, `personal-node.js`       | Exercise chat and personal lists against a node             |
| `test/fixtures/notices.js`                             | Notifications that Chrome displayed for a tab               |
| `test/fixtures/chat-tab.js`                            | Page scripts that send and find messages through the worker |
| `test/fixtures/chat-found.js`                          | Found a chat, group or feed in a tab and open it            |

## Keep this index complete

```sh
git ls-files 'application/static/*.js' | xargs -n1 basename | while read f
do grep -q "\`$f\`" docs/architecture/repo-index.md || echo "missing: $f"; done
```
