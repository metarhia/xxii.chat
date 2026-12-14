# Testing

## Suites

| Suite     | Command                | Files                            | Runs in                                   |
| --------- | ---------------------- | -------------------------------- | ----------------------------------------- |
| `unit`    | `npm run test:unit`    | mostly `test/*-logic.js`         | Node.js, shared modules imported directly |
| `backend` | `npm run test:backend` | `application/**/*.test.js`       | A real Impress server with `MODE=test`    |
| `smoke`   | `npm run test:smoke`   | `test/startup.js`                | Server and headless Chrome                |
| `browser` | `npm run test:browser` | chat, calls, devices, settings   | the same                                  |
| `media`   | `npm run test:media`   | recording, editor, studio, video | the same, with fake camera and microphone |

The lists are in `test/run.js`. A file in `test/` that is in no list, or in
two, stops every run: assign a new file there.

Together about 2 000 tests: 1 322 unit, 157 backend, 12 smoke, 398 browser, 99
media. One media test needs FFmpeg and is skipped without it.

## Run one thing

```sh
node --test test/markdown.js                          # one unit file
node --test --test-name-pattern="relay" test/ice.js   # by name
node --test test/chat-actions.js                      # one browser file
node test/run.js browser --shard 2/4                  # a CI shard
```

Browser tests start their own server on free ports with their own data and
their own Chrome profile. Your running server and browser are not touched.
They use much memory: do not run several suites at once on a small machine,
and lower `XXII_BROWSER_CONCURRENCY` to 1 when tests time out.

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

Use the helpers of `test/harness.js`: start a server, open Chrome contexts,
evaluate code in a page, wait for a condition. Read a small existing file
first, for example `test/reservation-indicator.js`.

- Wait for a state, never for a time.
- Click and type through the DevTools protocol when the gesture matters;
  synthetic events skip permission and focus rules.
- `app` is the application object in the page.
- Close what you open; a left process slows every later test.

## When a browser test fails

1. Run the file alone. Passing alone points to load or order.
2. Read the first failed subtest: later ones often follow from it.
3. Look at the server log that the harness prints.
4. Do not raise a time limit before you know what was slow.

Known causes: not enough memory, a Chrome that is too new or too old, and
port conflicts when a process from an aborted run is still there.

## Manual checks before a release

Not automated, because a headless browser cannot do them:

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
