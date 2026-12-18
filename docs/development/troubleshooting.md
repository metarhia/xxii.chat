# Troubleshooting

## Install and start

| Symptom                                                | Reason                                   | Do                                                                      |
| ------------------------------------------------------ | ---------------------------------------- | ----------------------------------------------------------------------- |
| `npm ci` refuses Git dependencies                      | npm without support for `allow-git=root` | Keep `.npmrc`. CI uses npm 11.21.3 on Node.js 25                        |
| `npm ci` cannot find a commit                          | A pinned commit is unavailable           | Verify the remote, access and exact lockfile revision                   |
| "uses an unsupported format; remove it to start fresh" | Unsupported storage metadata             | Preserve the root and check release compatibility before starting fresh |
| "Key records without protection state"                 | Key data is incomplete                   | Keep the files. Check the backup and logs for damage                    |
| "Application server configuration is invalid"          | A wrong value in `application/config`    | The lines above name the file and field                                 |
| `EADDRINUSE`                                           | Port 8000 or 3478 is in use              | `XXII_PORT`, `XXII_ICE_PORT`                                            |
| "Initialization timeout"                               | Start took more than 30 s                | Look for the slow hook in the log; large storage on a slow disk         |

## Browser

| Symptom                                                                        | Reason                                                                                           | Do                                                                                                  |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| "Could not start XXII Chat."                                                   | No Service Worker: plain HTTP on a name that is not localhost, private mode, or a blocked worker | Use HTTPS or `127.0.0.1`; the console names the error and its stack                                 |
| My code change does not show                                                   | The tab uses the cached release                                                                  | Restart the server and use Settings → About → check now                                             |
| A new version waits                                                            | A call, recording, transfer or editor is active, or the worker contract changed                  | Finish it; close all tabs and the installed window                                                  |
| "Local storage was created by an earlier version; clear site data to continue" | Old OPFS data                                                                                    | Check recovery material and backups before clearing site data. Clearing removes keys and recordings |
| Node key changed                                                               | Another data directory, or an attack                                                             | Compare the fingerprint with the operator, then review in Settings → Network                        |
| Direct message stored on one server                                            | The other write or file upload still waits                                                       | Check the row for the waiting server and check connectivity, block state and disk space             |
| Direct history stops loading                                                   | Low browser storage or a changed list                                                            | Free space and retry. For a change, review Settings → Node history with the operator                |
| Contact's server key changed                                                   | The advertised identity no longer matches                                                        | Check with the contact before using a new invitation. Pending entries stay on the device            |
| Everything is empty at a new address                                           | Data belongs to the origin, with port and scheme                                                 | Open the old address, or link the new one as a device                                               |
| Cannot create a chat                                                           | The account needs service and the device must be full                                            | Check Settings → Node access and Linked devices                                                     |
| Cannot list an open chat                                                       | Only a node administrator can change the catalogue                                               | Use the listed account's managing device after [first start](../operations/README.md#first-start)   |

## Calls

| Symptom                         | Reason                    | Do                                                                       |
| ------------------------------- | ------------------------- | ------------------------------------------------------------------------ |
| Only works on one network       | TURN unavailable          | Check the [listener, relay ports and NAT](../operations/README.md#https) |
| Camera or microphone is missing | Permission, or not HTTPS  | Browser site settings                                                    |
| "Call is full"                  | 8 people                  | `config/call.js`; more people load every participant                     |
| WHIP target refused             | A private or HTTP address | Use a public HTTPS endpoint                                              |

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

| Symptom                                                 | Reason                                         | Do                                                         |
| ------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------- |
| "Unassigned: …" from `test/run.js`                      | A new test file is in no suite                 | Add it to a list in `test/run.js`                          |
| Browser tests time out                                  | Memory or CPU                                  | One suite at a time, `XXII_BROWSER_CONCURRENCY=1`          |
| Chrome is not found                                     |                                                | `CHROME_BIN=/path/to/chrome`                               |
| `tsc` complains about a module                          | The `.d.ts` is behind the `.js`                | Change both together                                       |
| Library fix has no effect in the browser                | The bundle is old                              | `npm run static`                                           |
| `domain.x` is undefined                                 | The file has a syntax error, or it loads later | Read the server log; do not use other domains at load time |
| `canonical/type` for a plain object on the server       | The object was made in the sandbox realm       | Pass primitives into shared modules                        |
| `lib.shared.load()` returns a wrong value after an edit | The module is cached in the process            | Restart the server                                         |

## Useful places

- Settings → About: version, connection state, an activity log.
- Settings → Storage: sizes by area.
- DevTools → Application: worker, OPFS,
  caches. `chrome://webrtc-internals`: calls.
- `app` in the page console: the application object.
- `log/*.log` on the server.
