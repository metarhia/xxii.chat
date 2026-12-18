# Known defects

Severity: **medium** hurts some people or operators, **low** is cosmetic or only
for developers.

## Operation

| Id     | Severity | Defect                                                                                              | Where                                    | Workaround                                                                |
| ------ | -------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| DEF-02 | medium   | The certificate instructions copy files into `application/cert/`, but Impress reads only subfolders | `application/cert/default/README.md`     | Use a subfolder, see [docs/operations/README.md](../operations/README.md) |
| DEF-03 | low      | TURN over TLS listens on 127.0.0.1 with the names `localhost` and `127.0.0.1` only                  | `application/config/server.js` `turnTls` | Use UDP or TCP for external TURN                                          |

## Behaviour

| Id     | Severity | Defect                                                                                                 | Where         | Note                                      |
| ------ | -------- | ------------------------------------------------------------------------------------------------------ | ------------- | ----------------------------------------- |
| DEF-07 | low      | A query with a permission callback can fail with `EBUSY` while the collection is written without pause | GlobalStorage | `query-pages.js` retries up to five times |

## Documentation and tooling

| Id     | Severity | Defect                                                                                                                        | Where                        |
| ------ | -------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| DEF-08 | medium   | `repository`, `bugs` and `homepage` point to `metatech-university/xxii.chat`. The clone instructions use `metarhia/xxii.chat` | `package.json`               |
| DEF-10 | low      | Some browser modules lack a matching `.d.ts`                                                                                  | `application/static`         |
| DEF-12 | low      | Chat, call and navigation logic share a large `domain.js` and one `default.css`                                               | `application/static`         |
| DEF-13 | low      | A failing browser or media shard can cancel unfinished shards of the same job                                                 | `.github/workflows/test.yml` |

## Adding a row

Take the next number. State what a person or operator sees, the place, and how to
avoid it. When it is fixed, delete the row and add a line to
[CHANGELOG.md](../../CHANGELOG.md). A vulnerability is reported as
[SECURITY.md](../../SECURITY.md) says, never in this list.
