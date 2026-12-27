# Impress

The application server: starts threads, loads application files into a
sandbox, serves API and static files, stops cleanly.

Full text: [reference/impress/README.md](reference/impress/README.md). Types
of the globals and configs: [impress.d.ts](reference/impress/impress.d.ts),
[config.d.ts](reference/impress/config.d.ts),
[core.d.ts](reference/impress/core.d.ts).

## What XXII.chat uses

| Feature                                   | Use                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Server groups in `config/server.js`       | `api` (owner of the storage), `rtc` for STUN and TURN, optional `turnTls`                        |
| `owner: true`                             | One thread opens GlobalStorage; `application.worker.owner` tells which                           |
| Protocol providers                        | `stun.turn` comes from metaice by its `metarhia.protocols` field                                 |
| Files as API                              | `application/api/<unit>/<method>.js`                                                             |
| `application.register(unit, methods, …)`  | The `globalstorage` unit, with limits from `config/services.js`                                  |
| `application.setProtection({ identity })` | The node's key, in the start hook of the database                                                |
| `application.callProviders`               | `domain.ice` gives metaice the list of revoked TURN credentials                                  |
| `application.setGuard`                    | `domain.admission.check` applies the rule for each RPC, including guest sessions and file grants |
| `application.setLimitKey`                 | `domain.auth` counts calls in flight by account, falling back to the client address              |
| Start and stop hooks                      | `db/globalstorage/start.js`, `stop.js`, `start` methods of domains                               |
| Live reload                               | Changed files of `application` are loaded again                                                  |
| Test runner                               | `**/*.test.js` with `MODE=test`                                                                  |

Impress loads `application/schemas`, which holds the name of the database
and custom types but no entities. GlobalStorage takes
its entity definitions from `application/static/storage-schema.js`.
XXII.chat authenticates devices through its own `auth` unit.

## How a call reaches the domain

An API file is one expression. In `application/api/ice/servers.js` the
method passes the connection to `domain.ice.serversFor`
in `application/domain/ice.js`. The domain checks the device, then uses
`config.metaice` and `npm.metaice.iceServers` to build the reply.

## Rules

- Impress loads schemas, `lib`, `db`, `bus` and `domain` in order. It runs
  start hooks before loading `api`. At load time avoid reading a domain
  that may load later.
- `access: 'public'` means no Impress session. XXII.chat has its own sign-in,
  so the guard selects a policy and the domain checks the operation.
- `application.callProviders({ name, method, args })` calls each thread of
  a provider, named by its package. It fails with `EPROVIDER` when the
  provider refuses and with `ETIMEOUT` after 10 s.
- `context.signal` reports cancellation or a deadline. A handler keeps
  its slot until it finishes.
- `grace` of services must be shorter than `stop` of the life cycle.
- Each port entry starts a thread. The API and pool workers load the
  application. Only the API thread owns storage. The ICE listeners load
  the protocol provider.
- Reload keeps modules that were loaded with `lib.shared.load()`. Restart after a
  change of a shared module.

## Work on it

Repository `metarhia/impress`, Node.js 22 or later. How to contribute:
[reference/impress/CONTRIBUTING.md](reference/impress/CONTRIBUTING.md);
security contact: [reference/impress/SECURITY.md](reference/impress/SECURITY.md).
