# Testing

## Suites

| Suite     | Command                | Files                            | Runs in                                   |
| --------- | ---------------------- | -------------------------------- | ----------------------------------------- |
| `unit`    | `npm run test:unit`    | mostly `test/*-logic.js`         | Node.js, shared modules imported directly |
| `backend` | `npm run test:backend` | `application/**/*.test.js`       | A real Impress server with `MODE=test`    |
| `smoke`   | `npm run test:smoke`   | `test/startup.js`                | Server and headless Chrome                |
| `browser` | `npm run test:browser` | chat, calls, devices, settings   | the same                                  |
| `media`   | `npm run test:media`   | recording, editor, studio, video | the same, with fake camera and microphone |

`test/run.js` checks that each top-level test file outside its helper
list belongs to exactly one suite. `npm run test:all` runs smoke, unit,
backend, browser and media in that order. `npm test` runs lint, format
and type checks.

The smoke test for a release upgrade checks that the previous worker
still serves its client while the new worker waits. After leaving the
site, the test waits for Chrome to activate that specific worker before
opening the app again. Reaching a blank page alone does not guarantee
that Chrome has released the old client.

The browser suite runs ordinary files two at a time by default and
runs the files selected by `liveFile` one at a time. Media defaults to
one file at a time. FFmpeg is used for remux and studio checks.

Chrome on Linux cannot encode AAC, so `recording-aac.js` puts the sound of
`test/fixtures/tones.aac` into an MP4 of its own. The tones change at the edges of
the cuts in the test. FFmpeg 9 made the file:

```sh
ffmpeg -f lavfi -i "aevalsrc='0.8*sin(2*PI*t*if(lt(t,1.113),375,if(lt(t,1.907),1875,if(lt(t,2.463),750,if(lt(t,3.257),2250,1125)))))':s=48000:d=4.2" -c:a aac -b:a 64k -f adts test/fixtures/tones.aac
```

For unit, smoke, browser and media, each file has 15 minutes from
startup to process exit, including cleanup. A file that exceeds the
limit fails by name, even if all its tests passed. The runner stops the
file and its children, removes its temporary directory and runs the
remaining files. The suite exits with 1 if any file failed.

## Run one thing

```sh
node --test test/markdown.js                          # one unit file
node --test --test-name-pattern="relay" test/ice.js   # by name
node --test test/chat-actions.js                      # one browser file
node test/run.js browser --shard 2/4                  # a CI shard
node test/harness.js --app-tests chats periods        # chosen backend files
```

Backend files are named without `.test.js`; without names every file runs.
Each file runs in a server of its own: a copy of `application/` with only
that test, its own ports and data folder. Four run at once, and the log of a
file comes in one piece when it ends. A file still running after 5 minutes
is stopped and fails. The run ends with the count and the names that
failed, and exits with 1 if any did.

Browser tests start their own server on free ports with their own data and
their own Chrome profile. Your running server and browser are not touched.
`chat-groups-browser.js` needs no node: it serves `application/static` from
a small server of its own and tries the components alone;
`chat-groups-node.js` tries the same groups with a node and three accounts.
`worker-uploads.js` runs the real tab and worker bundles against a local
Metacom server. It checks a failed restore, a locked file store, uploads by
all three tab clients and the bytes of a GlobalStorage upload to the node.
`openAs` follows and opens the node's general chat. It asks to follow
again only after the last ask ended: each ask is a personal write, and
later writes of the tab wait behind it. Use `app.chat` in the
tab or `await harness.general()` in the test for its scope. Open more chats
with `foundChat` from `test/fixtures/chat-found.js`. Its `openSizedAs` sets the
viewport and touch input for a signed-in tab. For paired devices, use
`installation.openMember()` from the pairing kit to follow the same chat
in the installation's browser context. Open an invitation with `linkByUrl`.
Page scripts send and find messages with `test/fixtures/chat-tab.js`:
`CHAT_READY` waits for the open chat, and `chatScript(body)` gives the body
`chatSend`, `chatPublish`, `chatFind`, `chatConfirmed` and `chatEntries`, which
use the worker and the open windows as the tab does. Wait for
`chatConfirmed` before clicking a newly sent row by screen position.
They use much memory: do not run several suites at once on a small machine,
and lower `XXII_BROWSER_CONCURRENCY` to 1 when tests time out.

## Accounts on the test node

A test node is private. The harness names the fixture account `node-admin`
(`createAdmin` in `test/fixtures/multi-device/account-build.js`) in
`XXII_NODE_ADMINS` of every server it starts, and accepts new accounts:

- Backend: `login` of `session-client.js` accepts the account on its first
  sign-in. Pass `{ accept: false }` to keep it unknown; `accept` and `decide`
  change the state later. A principal attached without a membership, as in
  `call` and `presence`, is accepted by `createFakes` of
  `test/fixtures/multi-device/fake-accounts.js`.
- The browser harness normally opens a desk, a connection of `node-admin`
  that accepts each request for access as it arrives, the way an
  administrator does. `closeDesk(server)` stops it, so requests wait.
- For Node.js clients, `acceptAccount(account)` asks for access and waits
  for the desk to accept the account. `connectAs` only signs in.
- The first harness `run` or `wait` with a connected account and the
  `admission` API asks for access and waits up to 5 seconds for the desk.
  `admission` loads after the local API. `openAs`, `openPerson`,
  `openSized` and `acceptPerson` also wait until the tab is reconnected as
  accepted. `admission-browser` keeps an account waiting and checks what
  the person sees.

## The clock of a test node

Each five-minute period with entries gets a signed record. `createClock(dir)` of
`test/fixtures/node-clock.js` gives `environment` for `startCallServer`, which
loads `node-clock-preload.js` into every thread of the node, and `to(time)`
and `by(ms)`, which move the node's `Date.now` forward, also in the
application's contexts. A timer whose time a move passed fires at once, so
a period closes as soon as the clock passes its end. Move the clock only
while no call is running: a call's timeout fires too. A move of more than
`auth.idle` ends the sessions; sign in again. `new Date()` keeps the real
time. `test/period-clock.js` shows closes, proofs, a rotated key, a held
clock and a check that goes on after a restart. `test/node-history-node.js`
runs the device's `node-history.js` in Node.js against the node, without a
browser.

## Delivery and recovery

`test/chat-delivery-node.js` checks group delivery, independent ordering
on two nodes, missing entries after a restore, guest conflicts and read
marks. `test/two-node-files.js` sends a 20 MiB file each way and checks
both copies. `test/chat-history-logic.js` exercises background loading.

In `test/chat-lists-logic.js`, `confirmedPage` waits for the expected
`head.seq` and a `confirmed` item with the given `opId` on the same page.
The head can advance while the item still appears as `pending`.

`test/two-nodes-browser.js` and `test/mesh-auth.js` serve a node over TLS
with the certificate in `application/cert/default`. Run `generate.sh` there
once; CI runs it before the browser shards.

`test/two-nodes-browser.js` uses two local servers and three Chrome
profiles. It follows a contact link through the screens, checks file
downloads byte for byte, stops and restarts each server and opens the
chat offline. It also checks calls, contact and device removal, and
the warning when a different server answers at the same address.
After an invitation, both workers must show an open conversation with
the acceptance sent and no pending request. Before Bob writes while
blocked, Alice's worker must record the signed policy digest in
`direct-pairs`. The Unblock button can appear before her node has the
block. Receiving the queued message proves that the node has lifted it.
After removal, the pair must disappear before the next invitation.

Before taking a device offline, `off()` waits for the image previews to
finish. If DevTools stops the worker during a fetch, Chrome can restart
it to retry the request even after the tab has left the chat.

## Choose the level

| You changed                       | Write                                                             |
| --------------------------------- | ----------------------------------------------------------------- |
| Rules, formats, calculations      | a unit test: no DOM, no network, `test/fakes.js`, `test/fixtures` |
| A server method                   | `application/domain/<module>.test.js`                             |
| Something a person sees or does   | a browser test with real mouse and keyboard events                |
| Capture, playback, files of media | a media test that checks the real output                          |
| A crypto format                   | fixtures from `test/fixtures/multi-device/generate*.js`           |

A test must fail without the change. Do not test that a function exists, or
repeat the implementation.

## Write a backend test

```js
({
  name: 'Presence',
  options: {},
  async run(t) {
    await t.test('an unknown device cannot announce', async () => {
      const client = { on() {}, emit() {} };
      const result = domain.presence.announce(client, { peer: 'x', nick: 'y' });
      node.assert.strictEqual(result, false);
    });
  },
});
```

## Write a browser test

Start the node with `harness.startCallServer(t, environment)`, then open
Chrome with `harness.launch(t)`. To restart on the same data, call
`stopServer(server)` and pass `server.xxiiData` as the third argument to
`startCallServer`. See `test/stale-alert.js` for a small browser test.

Register each resource as soon as it opens. Use `harness.defer(t, close)`
for clients, `harness.defer(t, close, 'servers')` for a relay or listener
and `harness.temporary(t, prefix)` for a folder. A single hook closes pages
and browsers, stops servers, then removes folders. Each group runs in
reverse order and cleanup continues if a step throws.

- Wait for a state, never for a time.
- `harness.wait` returns the first truthy value. Read a code or fill a field
  in the same poll that finds it. In the pairing kit, the worker can accept
  approval before the tab removes the previous merge notice. Only a newer
  merge revision calls for another approval.
- In `test/studio.js`, read the asset ID in the poll that finds the button
  for the uploaded file. A deleted file can still be listed after it has
  left storage.
- Click and type through the DevTools protocol when the gesture matters;
  synthetic events skip permission and focus rules.
- `app` is the application object in the page.
- `openAs` opens the node's `general`, an open chat the tab follows.
  `openChat(browser, session, chat)` opens another chat, and `foundChat` of
  `test/fixtures/chat-found.js` founds a chat, group, closed group or feed
  with a name and opens it.
- In `test/call-scenarios.js`, wait for `app.groups.roleOf(chat)` to return
  `'owner'` in the caller's tab before starting the group call. Invitees can
  accept before the caller's tab learns its role.
- `startCall(t, browser)` from `test/fixtures/media-call.js` joins two
  accounts in the node's general chat and waits for both media links.
  It returns the tabs as `first` and `second` and their session IDs as
  `left` and `right`. The studio and stream tests use `joinCall(page, token)`
  from the same fixture to join one participant at a time.
- Close what you open; a left process slows every later test.

## When a browser test fails

1. Run the file alone. Passing alone points to load or order.
2. Read the first failed subtest: later ones often follow from it.
3. Look at the server log that the harness prints. When a page does not
   start, the failure also shows the error the page logged and the last
   lines of the Service Worker console, with exceptions at import.
4. Do not raise a time limit before you know what was slow.

Known causes: not enough memory, a Chrome that is too new or too old, and
port conflicts when a process from an aborted run is still there.

## Manual checks before a release

Use real devices and networks for these checks.

- [ ] Permission prompts for camera, microphone and notifications
- [ ] Clicks on system notifications, sounds of a real ring
- [ ] Install as an app, start without network, update
- [ ] Long press, swipe and Back on a real phone
- [ ] Switching cameras on a phone; a call with the screen locked
- [ ] Save to a folder and "Save as" on the desktop
- [ ] A call between two networks through TURN
- [ ] Safari and Firefox, at least reading and writing (not supported)

## Not covered

Load, long running stability, accessibility with a screen reader, browsers
other than Chrome, and a power failure of the node.
