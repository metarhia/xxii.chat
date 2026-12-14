# Metacom

RPC, events and byte streams between browser, worker, node and peers. One
protocol over WebSocket, HTTP, WebRTC data channels and MessagePort, with
optional sealed sessions between the two ends.

Full text: [reference/metacom/README.md](reference/metacom/README.md), types:
[metacom.d.ts](reference/metacom/metacom.d.ts).

## Where XXII.chat uses it

| Class or option                   | Use                                                      | Code                                                          |
| --------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| `Metacom`                         | Tab → worker, worker → node, peer client                 | `application.js`, `worker-runtime.js`, `selected-upstream.js` |
| `MetacomProxy`                    | The Service Worker as a router between tabs and the node | `worker-runtime.js`                                           |
| `MetacomPeer`, `RtcConnection`    | Links between devices; media slots of calls              | `mesh.js`, `video-swarm.js`, `call.js`                        |
| Server in Impress                 | `application/api/<unit>/<method>.js`                     | Impress starts it                                             |
| `metarhia.metacom.Metacom.create` | A child node connects to its parent                      | `application/domain/node-peer.js`                             |
| `protection` options              | Node key pin, device keys on peer links                  | `node-trust.js`, `peer-session.js`                            |
| `exportBinding(label, context)`   | Binds a sign-in to the connection                        | `auth.js`, `application/domain/auth.js`                       |
| `protect: true`                   | All units on mesh links                                  | `mesh.js`                                                     |

The browser bundle is `application/static/metacom.js`, generated.

## The calls you need

```js
const metacom = Metacom.create('wss://example.org');
await metacom.open();
await metacom.load('presence');
const people = await metacom.api.presence.list();
metacom.api.presence.on('changed', (data) => {});
```

- `load(...units)` asks the other side for method names, then
  `api.<unit>.<method>(args, { signal })` calls. A call that is cancelled
  tells the other side to stop.
- A stream goes beside a call: create it, pass its `id` as an argument, write,
  `end()`. The receiver uses `getStream(id)`. Await `drain()` when `write()`
  returns `false`.
- `metacom.protection` describes the link: hops, encryption, endpoint session.

## Rules

- Wire calls time out by `callTimeout`. Cancelling does not undo work that was
  finished: make methods safe to repeat.
- `protection.endpoint: 'required'` never falls back. `'auto'` may; show it.
- Never judge a person by `clientId` or `peerId`: use the session's key or
  the node's sign-in.
- A worker that restarts loses its streams. Tabs attach their ports again.
- `register()` returns a function that takes back exactly that registration.

## Limits to know

- Cancellation is a request. A handler that ignores `signal` goes on.
- HTTP transport has no endpoint session.

## Work on it

Repository `metarhia/metacom`, Node.js 22 or later. `npm test` runs lint,
types and tests, `npm run build` makes the browser bundle. Security contact:
[reference/metacom/SECURITY.md](reference/metacom/SECURITY.md).
