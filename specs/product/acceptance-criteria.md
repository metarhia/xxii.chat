# Acceptance criteria

Each criterion can be checked. "Test" names the file in `test/` that proves
it (`domain/*.test.js` is in `application/`). _Manual_ means no automatic
test exists.

## Chat

| Story | Criterion                                                                                                             | Test                                       |
| ----- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| CH-01 | Given no connection, when I send a message, then it shows at once and reaches the server after reconnecting           | `browser.js`                               |
| CH-01 | Given the node is down, when two authorized peers are linked, then they exchange permitted data and nothing else      | `browser.js`, `mesh-auth.js`               |
| CH-02 | Replies share the colour of their root; selecting a thread tints its rows; `Esc` returns to the saved scroll position | `chat-replies.js`                          |
| CH-03 | A selected fragment becomes the stored quote, at most 300 characters; clicking a quote jumps to its message           | `chat-replies.js`                          |
| CH-04 | Only the author can edit or delete; a deleted message with replies keeps a placeholder                                | `chat-actions.js`, `multi-device-chat.js`  |
| CH-05 | Unsafe links and raw HTML render as text; images never load from Markdown                                             | `chat-markdown.js`, `markdown.js`          |
| CH-06 | One vote per person per option; votes stay with their option when the text around it changes                          | `chat-markdown.js`, `multi-device-chat.js` |
| CH-07 | A post opens in place with an outline and its replies                                                                 | `browser.js`                               |
| CH-08 | A device receives only the channels it selected; the node refuses other scopes                                        | `hosted-selection.js`                      |
| CH-09 | One notification per message even with two hidden tabs; none while a tab is visible; text only if allowed             | `notifications-settings.js`                |
| CH-10 | Search keeps a clicked result in view; `Ctrl+K` finds hidden items and opening one restores it                        | `search.js`, `sidebar-actions.js`          |
| CH-11 | A voice and a round video message arrive playable, at most 60 seconds                                                 | `chat-video-collections.js`                |
| CH-12 | The form shows who else edits or reserves the record and never blocks saving                                          | `reservation-indicator.js`                 |

## Direct messages and contacts

| Story | Criterion                                                                                                  | Test                                               |
| ----- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| DM-01 | An invite link opens a request form and the request reaches the other person                               | `chat-video-collections.js`                        |
| DM-02 | Until accepted, the conversation stays closed; a blocked user's new messages do not arrive                 | `multi-device-chat.js`, `direct-block-logic.js`    |
| DM-03 | No plaintext of a direct message exists in the node's files; a third user cannot join                      | `multi-device-chat.js`, `browser.js`               |
| DM-04 | States move only forward: pending, relayed, delivered, read                                                | `direct-receipts-logic.js`, `multi-device-chat.js` |
| DM-05 | With ciphertext storage on, an offline recipient gets the message and can open its attachment after return | `multi-device-chat.js`                             |

## Devices and account

| Story | Criterion                                                                                                        | Test                                                        |
| ----- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| AC-01 | Each of the four methods links a device; a wrong code aborts; the fragment secret leaves no trace in the address | `pairing-browser.js`, `pairing-security.js`                 |
| AC-02 | Pins, hidden items, saved messages, drafts and read marks appear on the second device                            | `personal-state-browser.js`                                 |
| AC-03 | A revoked device is cut off and receives no new records                                                          | `personal-devices-browser.js`, `linked-devices.js`          |
| AC-04 | A warning stays until the recovery package is confirmed; an imported package restores the account                | `linked-devices.js`, `recovery-logic.js`                    |
| AC-05 | A locked app shows nothing of the content in any tab, also when the reload is cancelled                          | `lock-browser.js`, `worker-session-logic.js`                |
| AC-06 | An unencrypted connection is announced; a changed node key is refused until the person reviews it                | `protection-notice.js`, `node-pin.js`, `mesh-protection.js` |
| AC-07 | A conflict shows both versions and the fields; "keep both" changes nothing                                       | `conflict-dialog.js`, `conflict-service-logic.js`           |
| AC-08 | "Clear all" removes everything from the origin and the app starts as a new device                                | `site-data.js`                                              |

## Calls

| Story | Criterion                                                                                                    | Test                                                  |
| ----- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| CA-01 | Three people join, mute, share and leave; a reload leaves the call cleanly                                   | `call-scenarios.js`, `call-media.js`                  |
| CA-02 | Answering or declining in one tab stops the ring in all; a miss leaves a card with call back                 | `call-ring.js`                                        |
| CA-03 | A host mutes, removes and ends; link policy, lobby and lock admit exactly whom they should                   | `call-host.js`, `call-link.js`, `domain/call.test.js` |
| CA-04 | Share, reactions, hands and layouts work by mouse and keyboard                                               | `call-controls.js`, `call-keys.js`, `call-layouts.js` |
| CA-05 | With force relay, media flows over our TURN by UDP, TCP and TLS; a third participant can relay a broken link | `call-turn.js`, `call-relay.js`                       |
| CA-06 | Only another device of the same account can take the call, once, within 30 seconds                           | `domain/call.test.js`                                 |
| CA-07 | After a server restart the participants rejoin the same call and media continues                             | `call-scenarios.js`                                   |

## Recording and streaming

| Story | Criterion                                                                                                | Test                                        |
| ----- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| RE-01 | A five second recording is done, plays, and its file length equals the recorded length                   | `recording.js`, `recordings-library.js`     |
| RE-02 | A person who opted out is shown as opted out and is silent in the file                                   | `recording.js`                              |
| RE-03 | Cuts and joins export to a playable file; a failed save keeps the draft and the source                   | `recording-editor.js`, `video-editor.js`    |
| RE-04 | A studio cut appears in the recording; backstage people are not in the program                           | `studio.js`, `studio-stage.js`              |
| RE-05 | WHIP works directly and through the node when the service has no CORS; private addresses are refused     | `stream.js`, `domain/stream.test.js`        |
| RE-06 | A viewer can stream from another viewer after the publisher left; each piece is verified before it plays | `video-swarm.js`, `video-transfer-logic.js` |
| RE-07 | A recording interrupted by a crash is repaired and playable                                              | `recording-repair.js`                       |

## Node operator

| Story | Criterion                                                                                                    | Test                                            |
| ----- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| OP-01 | `npm ci && node server` serves the app on port 8000                                                          | `startup.js`                                    |
| OP-02 | Only an approved operator device can host new channels                                                       | `hosted-selection.js`, `domain/hosting.test.js` |
| OP-03 | With the default configuration `protected.*` answers `protected/storage-disabled`                            | `domain/protected.test.js`                      |
| OP-04 | With storage on, the node holds only ciphertext, and quotas apply                                            | `multi-device-files.js`, `domain/blobs.test.js` |
| OP-05 | A child node relays only the intersection of scopes; a contradictory signed history is quarantined           | `hosted-selection.js`, `recovery-transport.js`  |
| OP-06 | The `rtc` group answers STUN and, with a secret, TURN                                                        | `call-turn.js`, `domain/ice.test.js`            |
| OP-07 | An interrupted or changed download keeps the current release; an active call or recording is not interrupted | `startup.js`                                    |

## Developer

| Story | Criterion                                                                                                  | Test                                |
| ----- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| DE-01 | The steps in [docs/development/build.md](../../docs/development/build.md) work on a clean clone            | CI runs `npm ci` on a clean machine |
| DE-02 | [docs/architecture/repo-index.md](../../docs/architecture/repo-index.md) names every tracked source module | _Manual_, command in that file      |
| DE-03 | An unassigned test file fails every run                                                                    | `checkSuites()` in `test/run.js`    |

## Definition of done for a change

1. The behaviour is described by a criterion here or in a feature spec.
2. A test fails without the change and passes with it.
3. `npm test`, `npm run test:unit` and the affected browser suites pass.
4. Every touched `.js` module keeps its `.d.ts` in step.
5. Security-relevant changes keep the invariants in [docs/security/README.md](../../docs/security/README.md).
6. `CHANGELOG.md` has a line if a person or operator can notice the change.
