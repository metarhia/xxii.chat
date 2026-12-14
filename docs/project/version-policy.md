# Version policy

## Application

The version is in `package.json`, `package-lock.json` and
`application/static/manifest.json` (shown in the app); all three are equal.
Now: **0.2.0**. Tags are `v0.2.0`.

Before 1.0.0:

| Change                                                  | Version   |
| ------------------------------------------------------- | --------- |
| Fix without a change of format                          | 0.2.**x** |
| New feature, changed API, changed stored or wire format | 0.**x**.0 |

There are **no migrations before 1.0.0** ([decision 013](../../specs/adr/013-formats.md)). A release that cannot
read older data says so in `CHANGELOG.md` under "Breaking". The server stops
with a message, the app asks to clear the site data; nothing is removed
silently. Export recordings and take the recovery file before such an update.

From 1.0.0: semantic versions. Breaking changes of stored data come with a
migration, breaking changes of the server API with a major version.

## Formats and protocols

Each has its own number and changes only when the format does.

| Name                                          | Now          | Where                                    | If it changes                                    |
| --------------------------------------------- | ------------ | ---------------------------------------- | ------------------------------------------------ |
| Protocol between browser and node             | 1            | `protocol.js`                            | Refused with `protocol/unsupported`              |
| Crypto suite                                  | `xxii-md-v1` | `suite.js`                               | New suite name; no silent choice of a weaker one |
| Signed records (`v` and purpose `xxii:…:<n>`) | mostly 1     | the module of the record, `canonical.js` | New number; fixtures stay and are extended       |
| Contract between worker and tabs              | 8            | `release-contract.js`                    | Old tabs must close before the new worker starts |
| GlobalStorage formats (`gs:…:<n>`)            | per format   | GlobalStorage                            | `ECORRUPT`, start with an empty root             |
| Metacom endpoint session and wire records     | per format   | Metacom                                  | `EHANDSHAKE`, no fallback to an unprotected link |

Numbers never go back to 1 and are never used twice.

When you raise `WORKER_CONTRACT`, the file `.release-v<n>.json`, the cache name
and the update channel follow automatically; fix the mentions in `README.md`.

## Dependencies

| Package                                          | Rule                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `globalstorage`, `impress`, `metacom`, `metaice` | Branch in `package.json`, **exact commit** in `package-lock.json`, until they are released on npm |
| `metautil`                                       | Semver range from npm                                                                             |
| Others                                           | Come with the libraries. New direct ones need approval                                            |

- `npm ci` installs the lockfile exactly; use `npm install` only to change it.
- The pinned commit must be in the library's main branch. Do not squash or
  rebase the branch that contains it: the id would change.
- The bundles in `application/static` are from the same commits. Update both
  in one commit ([docs/development/build.md](../development/build.md)).
- Update one library at a time, with the full test run.

Pinned now:

| Library       | Version | Commit    |
| ------------- | ------- | --------- |
| GlobalStorage | 1.0.0   | `9e971a9` |
| Metacom       | 3.2.6   | `14269ef` |
| Impress       | 3.1.2   | `5a014a3` |
| metaice       | 0.0.1   | `50e2eaa` |

## Runtimes

| Runtime        | Support                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------- |
| Node.js        | The active LTS (24) and the current release (25). Older ones are dropped with a minor version |
| Chrome         | The current stable version                                                                    |
| Other browsers | Not supported                                                                                 |

## Branches and releases

- `main` is always releasable. Work is in branches with pull requests.
- History is linear: no merge commits, few commits, each complete.
- Only the latest version gets fixes; there are no release branches.
