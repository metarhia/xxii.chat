# Non-functional requirements

Columns: **Kind** says how strong the number is. _Limit_: the code enforces
it. _Tested_: an automatic test checks it. _Rule_: a review checks it.

## Availability and offline work

| Id     | Requirement                                                                                         | Kind          | Source                             |
| ------ | --------------------------------------------------------------------------------------------------- | ------------- | ---------------------------------- |
| NFR-01 | The installed app starts without a network from its last complete release                           | Tested        | `test/startup.js`                  |
| NFR-02 | Reading and writing work without a node; pending writes survive a restart                           | Tested        | `test/browser.js`                  |
| NFR-03 | A navigation waits at most 3 s for the release check, then uses the cache                           | Limit         | `static/worker.js` `NAVIGATION_MS` |
| NFR-04 | A start that does not finish in 35 s shows "Try again" instead of an endless spinner                | Limit, tested | `static/index.html`                |
| NFR-05 | A frozen browser owner is replaced: the storage lease is renewed every 60 s and expires after 120 s | Limit, tested | GlobalStorage root lease           |
| NFR-06 | An update never interrupts a call, recording, transfer or open editor                               | Tested        | `test/startup.js`                  |

## Performance

| Id     | Requirement                                                                 | Kind   | Source                                    |
| ------ | --------------------------------------------------------------------------- | ------ | ----------------------------------------- |
| NFR-10 | A request answers or fails in 5 s; binary range streams may take 180 s      | Limit  | `config/network.js`, `config/services.js` |
| NFR-14 | A 50 MiB file is sealed and uploaded without loading it into memory at once | Tested | `test/multi-device-files.js`              |
| NFR-15 | A call of 4 adapts bitrate and stops hidden video                           | Tested | `test/call-bandwidth.js`                  |

## Capacity limits

| Id     | What                                | Value                                                                            | Where                                             |
| ------ | ----------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------- |
| NFR-20 | Call participants, cameras, screens | 8, 6, 2; lobby 20; 3 calls per host                                              | `config/call.js`                                  |
| NFR-21 | Text of a message, of a post        | 4 096, 65 536 characters                                                         | `static/chat.js`                                  |
| NFR-22 | Chat attachment                     | 10 MB                                                                            | `static/chat.js`                                  |
| NFR-23 | Shared video                        | 256 GiB, up to 16 384 chunks of 1–16 MiB, 96 MiB cache per swarm, 2 chunks ahead | `static/file-manifest.js`, `static/file-swarm.js` |
| NFR-24 | Devices per account                 | 32                                                                               | `static/account-list.js`                          |
| NFR-25 | Signed-in connections per node      | 4 096                                                                            | `config/auth.js`                                  |
| NFR-26 | Open chats per catalogue page       | 64                                                                               | `domain/catalogue.js`                             |
| NFR-27 | Entries of a chat, personal records | No limit of entries or bytes; a blob up to 16 MiB                                | `config/blobs.js`                                 |
| NFR-28 | WebRTC mesh links per installation  | 16                                                                               | `static/mesh.js`                                  |
| NFR-29 | Concurrent requests                 | 1 000 running, 2 000 waiting, then 503                                           | `config/network.js`                               |

Reaching a limit is an explicit error, never silent loss.

## Security and privacy

| Id     | Requirement                                                                                                                                                                                                                                             | Kind           | Source                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------- |
| NFR-30 | No plaintext of direct messages, personal data or protected files on a node                                                                                                                                                                             | Tested in part | `test/multi-device-chat.js`           |
| NFR-32 | Private keys never leave the Service Worker or appear in RPC replies and logs                                                                                                                                                                           | Tested in part | `test/identity-service-logic.js`      |
| NFR-33 | A changed node key is refused until the person accepts it                                                                                                                                                                                               | Tested         | `test/node-pin.js`                    |
| NFR-34 | Every shell file is checked against its SHA-256 before use                                                                                                                                                                                              | Tested         | `test/startup.js`                     |
| NFR-35 | No analytics. The page asks no third party except Google Fonts for its font; public STUN is off until the person turns it on; audio and text of closed and direct chats reach the browser's speech service only when the person allows it on the device | Tested in part | `test/ice.js`, `test/speech-logic.js` |

Details: [docs/security/README.md](../../docs/security/README.md).

## Usability and accessibility

| Id     | Requirement                                                                         | Kind           | Source                                         |
| ------ | ----------------------------------------------------------------------------------- | -------------- | ---------------------------------------------- |
| NFR-40 | Everything works by keyboard; menus and toolbars have roles and names               | Tested in part | `test/menu.js`, `test/call-controls.js`        |
| NFR-41 | Light theme text has a contrast of 7:1 or better                                    | Tested         | `test/app-settings-logic.js`                   |
| NFR-42 | Phone width without horizontal overflow, with safe areas and the on-screen keyboard | Tested in part | `test/linked-devices.js`, `test/call-phone.js` |
| NFR-43 | Reduced motion is respected                                                         | Limit          | `static/default.css`                           |
| NFR-44 | Surfaces are separated by background colour, never by 1px borders                   | Rule           | interface convention                           |

## Maintainability

| Id     | Requirement                                             | Kind   | Source           |
| ------ | ------------------------------------------------------- | ------ | ---------------- |
| NFR-50 | Lint, formatting and types are clean with zero warnings | Tested | `npm test` in CI |
| NFR-51 | Five direct runtime dependencies, all from Metarhia     | Rule   | `package.json`   |
| NFR-52 | Every test file belongs to exactly one suite            | Tested | `test/run.js`    |

## Compatibility

| Id     | Requirement                                      | Kind         |
| ------ | ------------------------------------------------ | ------------ |
| NFR-60 | Server: Node.js 24 and 25 on Linux               | Tested in CI |
| NFR-61 | Client: current Google Chrome on desktop         | Tested in CI |
| NFR-62 | Client: Chrome on Android, Safari, Firefox, Edge | Not tested   |
