# Metautil

Small helpers shared by the Metarhia libraries.

Full text: [reference/metautil/README.md](reference/metautil/README.md), types:
[metautil.d.ts](reference/metautil/metautil.d.ts).

## What XXII.chat uses in the browser

| Function       | Use                                                    |
| -------------- | ------------------------------------------------------ |
| `Emitter`      | Events of the mesh, calls, stores                      |
| `delay`        | Wait with an `AbortSignal`                             |
| `generateUUID` | IDs of channels, messages, posts, files and recordings |
| `isHashObject` | Is the value a plain object                            |
| `jsonParse`    | Parse or `null`, without a throw                       |

The bundle is `application/static/metautil.js`, generated. On the server the
whole library is `metarhia.metautil`.

Look here before writing a helper: random ids, durations (`'10s'`), sizes,
semaphore, pool, errors with codes, async queues and iterators, network and
HTTP helpers. Semver range `^5.5.2`.

## Rules

- `Emitter.emit()` is asynchronous and waits for the listeners. Catch its
  rejection, or use `emitError` of Metacom where an `error` listener may be
  missing.
- Do not add a helper to Metautil for one caller ([decision 001](../../specs/adr/001-responsibilities.md)).
