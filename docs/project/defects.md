# Known defects

Severity: **medium** hurts some people or operators, **low** is cosmetic or only
for developers.

## Operation

| Id     | Severity | Defect                                                                                              | Where                                    | Workaround                                                                |
| ------ | -------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| DEF-01 | medium   | Two processes on one data directory are not refused and damage it                                   | GlobalStorage on Node.js                 | One process per directory                                                 |
| DEF-02 | medium   | The certificate instructions copy files into `application/cert/`, but Impress reads only subfolders | `application/cert/default/README.md`     | Use a subfolder, see [docs/operations/README.md](../operations/README.md) |
| DEF-03 | low      | TURN over TLS listens on 127.0.0.1 with the names `localhost` and `127.0.0.1` only                  | `application/config/server.js` `turnTls` | Make host and domains configurable                                        |

## Behaviour

| Id     | Severity | Defect                                                                                                 | Where                          | Note                                                 |
| ------ | -------- | ------------------------------------------------------------------------------------------------------ | ------------------------------ | ---------------------------------------------------- |
| DEF-04 | medium   | Detaching synchronization also cancels direct transfers with peers                                     | GlobalStorage `sync.detach()`  | The video player asks for the piece again            |
| DEF-05 | low      | A removed file that another context still reads is reported busy and not collected later               | GlobalStorage `collectBinary`  | Space comes back after another collection or reset   |
| DEF-06 | low      | Deleted records keep small markers for ever                                                            | GlobalStorage, CRDT tombstones | Needed against returning data; a horizon is possible |
| DEF-07 | low      | A query with a permission callback can fail with `EBUSY` while the collection is written without pause | GlobalStorage                  | Callers retry (`query-pages.js`)                     |

## Documentation and tooling

| Id     | Severity | Defect                                                                                                                                       | Where                        |
| ------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| DEF-08 | medium   | `repository`, `bugs` and `homepage` point to `metatech-university/xxii.chat`, which does not resolve; the repository is `metarhia/xxii.chat` | `package.json`               |
| DEF-09 | low      | `metaschema` does not list Node.js 25 in `engines`, while CI tests it                                                                        | metaschema 2.2.2             |
| DEF-10 | low      | About half of the browser modules have no `.d.ts`, so `tsc` sees only inferred types                                                         | `application/static`         |
| DEF-11 | low      | `application/schemas` holds nine entity files that nothing reads; the real schema is `storage-schema.js`                                     | `application/schemas`        |
| DEF-12 | low      | `domain.js` (7 070 lines) and `default.css` (7 909) are hard to change safely                                                                | `application/static`         |
| DEF-13 | low      | When one media shard fails, CI cancels the others, so the second problem shows only in the next run                                          | `.github/workflows/test.yml` |

## Adding a row

Take the next number. State what a person or operator sees, the place, and how to
avoid it. When it is fixed, delete the row and add a line to
[CHANGELOG.md](../../CHANGELOG.md). A vulnerability is reported as
[SECURITY.md](../../SECURITY.md) says, never in this list.
