# Libraries

Each library has a page about its use in XXII.chat. The table gives the
versions in `package-lock.json`. For Impress, Metacom, GlobalStorage,
Metautil and metaice the [reference copies](#keep-the-copies-right) reflect the library
source trees.
They can differ from the revisions installed by `npm ci`.

## Which one does what

```text
XXII.chat            product: people, devices, chats, calls, recording
├── Impress          server process: threads, loading code, API, shutdown
│   ├── Metacom      calls, events, streams over WebSocket, WebRTC, ports
│   ├── Metaschema   checks of data structures
│   ├── Metavm       runs application files in a sandbox
│   ├── Metaconfiguration, Metalog (Concolor), Metawatch
│   └── Metautil     helpers for all of them
├── GlobalStorage    records, files, queries, sync, keys; server and browser
├── metaice          STUN and TURN
└── Metautil         in the browser: Emitter, delay, ids
```

| Library                                   | Version       | Lockfile source                                                                   | Runs in         | Types in `reference/`                                        |
| ----------------------------------------- | ------------- | --------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------ |
| [Impress](impress.md)                     | 3.1.2         | Git `d3b57b5` [metarhia/impress](https://github.com/metarhia/impress)             | server          | `impress.d.ts`, `config.d.ts`, `core.d.ts`, `procedure.d.ts` |
| [Metacom](metacom.md)                     | 3.2.6         | Git `3bdad6d` [metarhia/metacom](https://github.com/metarhia/metacom)             | server, browser | `metacom.d.ts`                                               |
| [GlobalStorage](globalstorage.md)         | 1.0.0         | Git `cfa9226` [metarhia/globalstorage](https://github.com/metarhia/globalstorage) | server, browser | `globalstorage.d.ts`                                         |
| [metaice](metaice.md)                     | 0.0.1         | Git `e222267` [metarhia/metaice](https://github.com/metarhia/metaice)             | server          | `metaice.d.ts`                                               |
| [Metautil](metautil.md)                   | 6.0.0-alpha.0 | Git `e109794` [metarhia/metautil](https://github.com/metarhia/metautil)           | server, browser | `metautil.d.ts`                                              |
| [Metaschema](metaschema.md)               | 2.2.2         | Git `9ca670a` [metarhia/metaschema](https://github.com/metarhia/metaschema)       | server          | `metaschema.d.ts`                                            |
| [Metavm](metavm.md)                       | 1.4.5         | npm, [metarhia/metavm](https://github.com/metarhia/metavm)                        | server          | `metavm.d.ts`                                                |
| [Metaconfiguration](metaconfiguration.md) | 3.0.3         | npm, [metarhia/metaconfiguration](https://github.com/metarhia/metaconfiguration)  | server          | `config.d.ts`                                                |
| [Metalog](metalog.md)                     | 3.1.18        | npm, [metarhia/metalog](https://github.com/metarhia/metalog)                      | server          | `metalog.d.ts`                                               |
| [Metawatch](metawatch.md)                 | 2.0.0         | npm, [metarhia/metawatch](https://github.com/metarhia/metawatch)                  | server          | `metawatch.d.ts`                                             |
| [Concolor](concolor.md)                   | 1.1.4         | npm, [metarhia/concolor](https://github.com/metarhia/concolor)                    | server          | `concolor.d.ts`                                              |

Who uses whom: Impress uses Metacom, Metaschema, Metavm, Metaconfiguration,
Metalog, Metawatch and Metautil. Metacom and GlobalStorage use
Metautil. Metaschema uses Metautil, Metavm, Metaskills and `js-yaml`.
Metaconfiguration uses Metavm. Metalog uses Concolor and Metautil. The
others use nothing. There is [one copy](metautil.md#one-copy) of Metautil.

XXII.chat calls directly only GlobalStorage, Metacom, metaice, Metautil and
the globals of Impress.

## Which library should change

| Need                                                      | Place         |
| --------------------------------------------------------- | ------------- |
| A record, query, index, file, key, sync or conflict rule  | GlobalStorage |
| A call, event, stream, reconnection, protection of a link | Metacom       |
| Threads, limits, loading of files, shutdown               | Impress       |
| STUN, TURN                                                | metaice       |
| A general helper that two libraries already need          | Metautil      |
| People, devices, permissions, pairing, product rules      | XXII.chat     |

Reasons: [decision 001](../../specs/adr/001-responsibilities.md). The fix
goes to its library first, then XXII.chat takes the new commit
([docs/development/build.md](../development/build.md)).

## Keep the copies right

Copy the files in `reference/<library>/` byte for byte. For Impress,
Metacom, GlobalStorage, Metautil and MetaIce use the current source tree of
each library. For npm dependencies use the installed package or its matching
release if a file is missing.

Keep the existing file set. Take `README.md`, `LICENSE`, `SECURITY.md` and
`CONTRIBUTING.md` from the package root where present in the copy. Take
the declarations from `types/` for Impress and from the package root for
the other four of these. Keep the names used here. Check the
usage page against the application. Change the table only when the
lockfile changes.

Links inside the copies point into their own repositories and may not open
here.
