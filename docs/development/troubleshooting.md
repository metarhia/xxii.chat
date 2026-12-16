# Troubleshooting

## Install and start

| Symptom                                                | Reason                                                      | Do                                                              |
| ------------------------------------------------------ | ----------------------------------------------------------- | --------------------------------------------------------------- |
| `npm ci` refuses Git dependencies                      | npm without support for `allow-git=root`                    | Keep `.npmrc`; on Node.js 25 use npm 11.21.3 or later           |
| `npm ci` cannot find a commit                          | The library commit is not pushed, or its branch was removed | Push or restore it; the lockfile names exact commits            |
| "uses an unsupported format; remove it to start fresh" | Data of an older version                                    | Move `<XXII_DATA>/globalstorage` away and start                 |
| "Key records without protection state"                 | The same                                                    | The same                                                        |
| "Application server configuration is invalid"          | A wrong value in `application/config`                       | The lines above name the file and field                         |
| `EADDRINUSE`                                           | Port 8000 or 3478 is in use                                 | `XXII_PORT`, `XXII_ICE_PORT`                                    |
| "Initialization timeout"                               | Start took more than 30 s                                   | Look for the slow hook in the log; large storage on a slow disk |

## Browser

| Symptom                                                                        | Reason                                                                                           | Do                                                                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| "Could not start XXII Chat."                                                   | No Service Worker: plain HTTP on a name that is not localhost, private mode, or a blocked worker | Use HTTPS or `127.0.0.1`                                                     |
| My code change does not show                                                   | The tab uses the cached release                                                                  | Restart the server, then the version button, or reload with Shift            |
| A new version waits                                                            | A call, recording, transfer or editor is active, or the worker contract changed                  | Finish it; close all tabs and the installed window                           |
| "Local storage was created by an earlier version; clear site data to continue" | Old OPFS data                                                                                    | Settings → Storage → clear all; it also removes keys and recordings          |
| Node key changed                                                               | Another data directory, or an attack                                                             | Compare the fingerprint with the operator, then review in Settings → Network |
| Direct messages stay pending                                                   | No common path: the contact is offline and the node keeps no ciphertext                          | Wait, or enable `XXII_PERSIST_PRIVATE_CIPHERTEXT`                            |
| Everything is empty at a new address                                           | Data belongs to the origin, with port and scheme                                                 | Open the old address, or link the new one as a device                        |
| Cannot create a channel                                                        | The device is not an operator                                                                    | Add the device id, see [docs/operations/README.md](../operations/README.md)  |

## Calls

| Symptom                                      | Reason                    | Do                                                                       |
| -------------------------------------------- | ------------------------- | ------------------------------------------------------------------------ |
| Only works on one network                    | TURN unavailable          | Check the [listener, relay ports and NAT](../operations/README.md#https) |
| Camera or microphone is missing              | Permission, or not HTTPS  | Browser site settings                                                    |
| "Call is full"                               | 8 people                  | `config/call.js`; more people load every participant                     |
| WHIP fails with "The address is not allowed" | A private or HTTP address | Only for tests: `XXII_STREAM_ALLOW_*`                                    |

If the camera preview is still open, press **Join**. If both people already
see participant tiles, tap the connection bars on the other person's tile
on each device. The roster can arrive before audio and video.

- If ICE stays at `new` or `checking`, inspect the ICE settings and listener.
  With `No TURN server · relay only` the browser has no server to relay
  through. Check the TURN configuration. `TURN configured` alone does not
  establish that the device can reach it.
- Once the connection opens, check the selected candidate pair and compare
  outgoing audio and video rates on one device with incoming rates on the
  other. If audio arrives but is silent, check **Enable sound**, participant
  volume and the playback device.

To test TURN, temporarily enable **Settings → Network → Force relay** on both
devices before a new call. Check for `relay / relay` and restore the previous
settings afterwards.

## Development

| Symptom                                                 | Reason                                                          | Do                                                         |
| ------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------- |
| "Unassigned: …" from `test/run.js`                      | A new test file is in no suite                                  | Add it to a list in `test/run.js`                          |
| A test passes on Node.js 24 and stops early on 22       | The test runner of 22 does not wait for `AbortSignal.timeout()` | Use 24                                                     |
| Browser tests time out                                  | Memory or CPU                                                   | One suite at a time, `XXII_BROWSER_CONCURRENCY=1`          |
| Chrome is not found                                     |                                                                 | `CHROME_BIN=/path/to/chrome`                               |
| `tsc` complains about a module                          | The `.d.ts` is behind the `.js`                                 | Change both together                                       |
| Library fix has no effect in the browser                | The bundle is old                                               | `npm run static`                                           |
| `domain.x` is undefined                                 | The file has a syntax error, or it loads later                  | Read the server log; do not use other domains at load time |
| `canonical/type` for a plain object on the server       | The object was made in the sandbox realm                        | Pass primitives into shared modules                        |
| `lib.shared.load()` returns a wrong value after an edit | The module is cached in the process                             | Restart the server                                         |

## Useful places

- Settings → About: version, connection state, an activity log.
- Settings → Storage: sizes by area.
- `chrome://serviceworker-internals`, DevTools → Application: worker, OPFS,
  caches. `chrome://webrtc-internals`: calls.
- `app` in the page console: the application object.
- `log/*.log` on the server.
