# Metautil

Small helpers shared by the Metarhia libraries.

Full text: [reference/metautil/README.md](reference/metautil/README.md), types:
[metautil.d.ts](reference/metautil/metautil.d.ts).

## What XXII.chat uses in the browser

| Function       | Use                                                    |
| -------------- | ------------------------------------------------------ |
| `Emitter`      | Events of the mesh, calls, stores                      |
| `delay`        | Wait for whole milliseconds, with an `AbortSignal`     |
| `generateUUID` | IDs of channels, messages, posts, files and recordings |
| `isHashObject` | Is the value a plain object                            |
| `jsonParse`    | Parse or `null`, without a throw                       |

The bundle is `application/static/metautil.js`, generated. On the server the
whole library is `metarhia.metautil`. `domain/call.js` limits signals and
updates with its `TokenBucket`. It passes the monotonic time of the process,
so a change of the system clock does not affect the limits.

Look here before writing a helper: random ids, durations (`'10s'`), sizes,
semaphore, pool, errors with codes, async queues and iterators, network and
HTTP helpers, codecs for bytes, caches with a bound, ranges and addresses.

## One copy

`package.json` takes Metautil 6 from the Git branch `shared-utilities`. The
entry `overrides` gives the same copy to Impress, Metacom, GlobalStorage,
Metaschema and Metalog. npm reads `overrides` only from this file, not from
the libraries. `npm ls metautil` shows one version.

`metacom.js` and `globalstorage.js` in `application/static` import from
`./metautil.js`. The three come from one installation by `npm run static`. A
bundle beside a `metautil.js` without a name it needs fails at import. The
Service Worker installs them as one
[release](../development/build.md#release).

## Rules

- `Emitter.emit()` is asynchronous and waits for the listeners. Catch its
  rejection, or use `emitError` of Metacom where an `error` listener may be
  missing.
- Do not add a helper to Metautil for one caller ([decision 001](../../specs/adr/001-responsibilities.md)).
