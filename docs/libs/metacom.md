# Metacom

RPC, events and byte streams between browser, worker, node and peers. One
protocol over WebSocket, HTTP, WebRTC data channels and MessagePort, with
optional sealed sessions between the two ends.

Full text: [reference/metacom/README.md](reference/metacom/README.md), types:
[metacom.d.ts](reference/metacom/metacom.d.ts).

## Where XXII.chat uses it

| Class or option                 | Use                                                      | Code                                                          |
| ------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| `Metacom`                       | Tab → worker, worker → node, peer client                 | `application.js`, `worker-runtime.js`, `selected-upstream.js` |
| `MetacomProxy`                  | The Service Worker as a router between tabs and the node | `worker-runtime.js`                                           |
| `MetacomPeer`, `RtcConnection`  | Links between devices; media slots of calls              | `mesh.js`, `call.js`                                          |
| Server in Impress               | `application/api/<unit>/<method>.js`                     | Impress starts it                                             |
| `protection` options            | Node key pin, device keys on peer links                  | `node-trust.js`, `peer-session.js`, `device-credential.js`    |
| `exportBinding(label, context)` | Binds a sign-in to the connection                        | `auth.js`, `application/domain/auth.js`                       |
| `protect: true`                 | All units on mesh links                                  | `mesh.js`                                                     |

Tabs share the worker's connection to the selected node. The worker opens
a separate connection to a contact's node for
[guest access](../../specs/features/chat/two-nodes.md#signing-in-as-a-guest).
It checks the advertised key and signed node description. A guest session
belongs to one direct chat. The nodes do not connect to each other.

On a mesh link the WebRTC client and `MetacomPeer` both `register` local
methods before `open()`. Both use `call(unit, method, args, options)`.
The host selects the same `peerId` for the call and the protected readable.
Stream ids are opaque. Metacom prefixes them with `h:` or `c:` according to
the end that chose the id. A handler writes with `context.createStream`,
which follows the protection of the call.

The tab's connection to its Service Worker has no client registration.
The worker sends file requests as events and the tab replies to that worker.

## The calls you need

After sign-in a served device can load `presence` and request the
devices of a scope it may see. The node sends `presence/changed` to
subscribers.

- `load(...units)` asks the other side for method names, then
  `api.<unit>.<method>(args, { signal })` calls. A call that is cancelled
  tells the other side to stop.
- A stream goes beside a call: create it, pass its `id` as an argument, write,
  `end()`. The receiver uses `getStream(id)`. Await `drain()` when `write()`
  returns `false`.
- A call from a tab to its worker or the node lists the uploads it reads:
  `api.hold(args, { streams: [id] })`. Without the list the call goes before
  its upload.
- `metacom.protection` describes the link: hops, encryption, endpoint session.

## Rules

- Wire calls time out by `callTimeout`. Cancelling does not undo work that was
  finished: make methods safe to repeat.
- XXII.chat sets `protection.session` to `'required'` on node and mesh
  connections. `protection.endpoint` reports the resulting session.
- Never judge a person by `clientId` or `peerId`: use the session's key or
  the node's sign-in.
- A worker that restarts loses its streams. Tabs attach their ports again.
- `register()` returns a function that takes back exactly that registration.

## Limits to know

- Cancellation is a request. A handler that ignores `signal` goes on.
- HTTP transport has no endpoint session.
- The server allows large messages only to a client with a session of the
  application. The node gives it one (`client.initializeSession`) when a
  served device signs in or a guest attaches, and ends it with the sign-in.
  Its token stays in the node.
- A text message has at most 4 MiB, 256 KiB without that session. This
  holds for WebSocket and for WebRTC. A longer one closes the connection, so
  split a list of texts by its bytes as well as by its count. `BATCH_BYTES` of
  `chat-entry.js` is the size of one `chats/append`.
- A binary message has at most 16 MiB, 1 MiB without that session.
  `createBlobUploader` sends chunks of 64 KiB, `stream.write(bytes)` sends
  what it gets as one message.

## Work on it

Repository `metarhia/metacom`, Node.js 22 or later. `npm test` runs lint,
types and tests, `npm run build` makes the browser bundle. Security contact:
[reference/metacom/SECURITY.md](reference/metacom/SECURITY.md).
