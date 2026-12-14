# Impress

The application server: starts threads, loads application files into a
sandbox, serves API and static files, stops cleanly.

Full text: [reference/impress/README.md](reference/impress/README.md). Types
of the globals and configs: [impress.d.ts](reference/impress/impress.d.ts),
[config.d.ts](reference/impress/config.d.ts),
[core.d.ts](reference/impress/core.d.ts).

## What XXII.chat uses

| Feature                                   | Use                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------- |
| Server groups in `config/server.js`       | `api` (owner of the storage), `rtc` for STUN and TURN, optional `turnTls` |
| `owner: true`                             | One thread opens GlobalStorage; `application.worker.owner` tells which    |
| Protocol providers                        | `stun.turn` comes from metaice by its `metarhia.protocols` field          |
| Files as API                              | `application/api/<unit>/<method>.js`                                      |
| `application.register(unit, methods, …)`  | The `globalstorage` unit, with limits from `config/services.js`           |
| `application.setProtection({ identity })` | The node's key, in the start hook of the database                         |
| Start and stop hooks                      | `db/globalstorage/start.js`, `stop.js`, `start` methods of domains        |
| Live reload                               | Changed files of `application` are loaded again                           |
| Test runner                               | `**/*.test.js` with `MODE=test`                                           |

Not used: Impress sessions and `auth`, PostgreSQL, `application/schemas`,
scheduled tasks, balancing between ports.

## How application code looks

```js
({
  rooms: new Map(),

  join(client, { room }) {
    const principal = domain.auth.principal(client);
    if (!principal) return lib.shared.fail('auth/required');
    return domain.example.enter(room, principal.deviceId);
  },
});
```

A file is one expression. Its name and folder make the global name:
`application/domain/pairing.js` is `domain.pairing`.

Globals in the sandbox: `api`, `domain`, `lib`, `db`, `config`, `application`,
`context` (in API methods), `node` (Node.js modules), `npm` (dependencies),
`metarhia` (its libraries), `console`.

API file:

```js
({
  access: 'public',
  method: async ({ room }) => domain.example.join(context.client, { room }),
});
```

## Rules

- Load order is `lib`, `db`, `domain`, `api`. At load time do not read a
  domain that may load later.
- `access: 'public'` means no Impress session. XXII.chat has its own sign-in,
  so each method checks it.
- `context.signal` ends a call that was cancelled or timed out. Watch it in
  long work.
- `grace` of services must be shorter than `stop` of the life cycle.
- One thread per server group entry. State in a domain lives in that thread
  only.
- Reload keeps modules that were loaded with `lib.shared.load()`. Restart after a
  change of a shared module.

## Work on it

Repository `metarhia/impress`, Node.js 22 or later. How to contribute:
[reference/impress/CONTRIBUTING.md](reference/impress/CONTRIBUTING.md);
security contact: [reference/impress/SECURITY.md](reference/impress/SECURITY.md).
