# API specification

XXII.chat has three RPC surfaces. All use the Metacom protocol: calls with
a unit and a method, replies, events, and binary streams.

| Surface    | Between                      | Transport                          | Document               |
| ---------- | ---------------------------- | ---------------------------------- | ---------------------- |
| Server API | Service Worker or tab → node | WebSocket (`/api`)                 | [server.md](server.md) |
| Worker API | tab → Service Worker         | MessagePort through `MetacomProxy` | [worker.md](worker.md) |
| Peer API   | browser ↔ browser            | WebRTC data channel                | [peer.md](peer.md)     |

Events of all surfaces: [events.md](events.md). Error codes:
[errors.md](errors.md). This API is internal: it has no compatibility promise
before 1.0.0 ([docs/project/version-policy.md](../../docs/project/version-policy.md)).

## How a call travels

A tab has one connection, to the Service Worker. The worker answers its own
units and forwards the others to the node. So in a tab:

```js
const { api } = app.metacom;
await api.chat.query({ ... });      // answered by the worker
await api.presence.list({});        // forwarded to the node
```

A unit registered in the worker hides the server unit of the same name: the
worker refuses `hosting` calls of tabs, and `hosted` is their way to channel
selection.

## Conventions

- One argument object, one result. All server API files have
  `access: 'public'`; the domain method checks the caller. "Signed in" below
  means `auth/authenticate` succeeded on this connection.
- Refusals are `DomainError` codes such as `call/full`, listed in the API
  file's `errors`. Some methods answer `false`, `null` or an empty list.
- The caller's identity comes from the connection, never from an argument.
- Ids: `userId`, `deviceId` are 64 hex characters; a conversation is
  `<low>_<high>`; a call `endpoint` is `<deviceId>:<suffix>`.
- Times are Unix milliseconds. Sizes are bytes.
- Callers can pass `{ signal, timeout }` as the second argument; aborting
  cancels the call on the other side.

## Where the code is

| Kind    | File                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| Server  | `application/api/<unit>/<method>.js` → `application/domain/<module>.js`                                     |
| Worker  | services in `application/static`, registered in `worker-runtime.js`                                         |
| Peer    | `mesh.js`, `peer-file-link.js`, `hosted-peer-link.js`, `peer-transfer-link.js`, `video-swarm.js`, `call.js` |
| Storage | `registerStorage` in `application/db/globalstorage/start.js`                                                |

`system/introspect` returns the live list of server units and methods.

## Adding a server method

1. Create `application/api/<unit>/<method>.js` with `access`, `errors` and a
   one-line `method` that calls the domain.
2. In the domain method: take the principal from `domain.auth`, check the
   shape and size of every field, return `fail('<unit>/<reason>')`.
3. Add a test in `application/domain/<module>.test.js`.
4. Add the method here, and its events and errors.
