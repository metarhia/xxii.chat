# Version policy

## Application

The version is in `package.json`, `package-lock.json` and
`application/static/manifest.json` (shown in the app); all three are equal.
The application version is **0.2.0**. Release tags use `v<version>`.

Before 1.0.0:

| Change                                                  | Version   |
| ------------------------------------------------------- | --------- |
| Fix without a change of format                          | 0.2.**x** |
| New feature, changed API, changed stored or wire format | 0.**x**.0 |

There are **no migrations before 1.0.0** ([decision 013](../../specs/adr/013-formats.md)). A release that cannot
read older data says so in `CHANGELOG.md` under "Breaking". The server stops
with a message, the app asks to clear the site data; nothing is removed
silently. Export recordings and take the recovery file before such an update.

## Formats and protocols

Each has its own number and changes only when the format does.

| Name                                      | Now          | Where                                     | If it changes                                     |
| ----------------------------------------- | ------------ | ----------------------------------------- | ------------------------------------------------- |
| Protocol between browser and node         | 1            | `protocol.js`                             | Refused with `protocol/unsupported`               |
| Crypto suite                              | `xxii-md-v1` | `suite.js`                                | New suite name; no silent choice of a weaker one  |
| Account events and sign-in                | 2            | `account-list.js`, `auth.js`              | Check signed formats and fixtures                 |
| Chat entries and contact records          | 3            | `chat-entry.js`, `conversation-record.js` | Check signed formats and fixtures                 |
| Personal entries                          | 1            | `personal-list.js`                        | Check signed formats and fixtures                 |
| Contract between worker and tabs          | 9            | `release-contract.js`                     | Old tabs must close before the new worker starts  |
| GlobalStorage formats (`gs:…:<n>`)        | per format   | GlobalStorage                             | Check the exact diagnostic. Preserve damaged data |
| Metacom endpoint session and wire records | per format   | Metacom                                   | Required sessions fail closed                     |

When you raise `WORKER_CONTRACT`, the file `.release-v<n>.json`, the cache name
and the update channel follow automatically; fix the mentions in `README.md`.

## Dependencies

| Package                                          | Rule                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| `globalstorage`, `impress`, `metacom`, `metaice` | Branch in `package.json`, **exact commit** in `package-lock.json` |
| `metautil`                                       | Semver range from npm                                             |
| Others                                           | Come with the libraries. New direct ones need approval            |

- `npm ci` installs the lockfile exactly; use `npm install` only to change it.
- The pinned commit must be in the library's main branch. Do not squash or
  rebase the branch that contains it: the id would change.
- Regenerate browser bundles from the selected dependencies. Keep them
  with the lockfile ([docs/development/build.md](../development/build.md)).
- Update one library at a time, with the full test run.

See the [lockfile revisions and reference sources](../libs/README.md).

## Runtimes

| Runtime        | Support                                                                           |
| -------------- | --------------------------------------------------------------------------------- |
| Node.js        | `package.json` requires 24 or later. CI runs unit and backend suites on 24 and 25 |
| Chrome         | CI installs Google Chrome stable on Linux                                         |
| Other browsers | Not supported                                                                     |

## Branches and releases

- Work is reviewed in pull requests.
- History is linear: no merge commits, few commits, each complete.
- Only the latest version gets fixes; there are no release branches.
