# Build and release

There is no compile step. Browsers load the ES modules in
`application/static` as they are. "Building" means installing pinned
dependencies and, after a library update, copying three generated bundles.

## Requirements

| Tool          | Version                        | Needed for                                               |
| ------------- | ------------------------------ | -------------------------------------------------------- |
| Node.js       | 24 or later                    | everything                                               |
| npm           | 11.21.3 or later on Node.js 25 | installing Git dependencies (`.npmrc`: `allow-git=root`) |
| Git           | any                            | four dependencies come from GitHub                       |
| Google Chrome | current                        | browser and media tests                                  |
| openssl       | any                            | TLS tests and a local certificate                        |
| FFmpeg        | optional                       | one media test, skipped without it                       |

Linux is tested. Other systems may work.

## First run

```sh
git clone https://github.com/metarhia/xxii.chat.git
cd xxii.chat
npm ci
node server
```

Open `http://127.0.0.1:8000/`. Expected: the chat with `!general`, and "online"
in the profile row. Stop with Ctrl+C.

A second person on one computer: another browser profile. A second node:

```sh
XXII_PORT=8001 XXII_ICE_PORT=3479 XXII_DATA=/tmp/xxii-2 node server
```

## Commands

| Command                | What it does                                          | Time     |
| ---------------------- | ----------------------------------------------------- | -------- |
| `npm test`             | ESLint, Prettier and TypeScript checks. Runs no tests | a minute |
| `npm run fix`          | Fix lint and format                                   | a minute |
| `npm run types`        | TypeScript only                                       | seconds  |
| `npm run test:unit`    | Logic tests                                           | a minute |
| `npm run test:backend` | Domain tests inside a real server                     | a minute |
| `npm run test:smoke`   | Start, install and update in Chrome                   | minutes  |
| `npm run test:browser` | Chat, calls, devices in Chrome                        | long     |
| `npm run test:media`   | Recording, editor, studio, video in Chrome            | long     |
| `npm run static`       | Copy library bundles into `application/static`        | seconds  |

See [testing.md](testing.md) to run one file.

## Continuous integration

`.github/workflows/test.yml` runs on each pull request: smoke, then unit and
`npm test` on Node.js 24 and 25, then backend on both, then four browser and
two media shards. Browser and media shards stop together when one fails.

## Update a library

`metacom`, `impress`, `globalstorage` and `metaice` are Git dependencies. The
branch is in `package.json`, the exact commit in `package-lock.json`.

1. Merge the library change into its main branch first, as a fast-forward, so
   the commit id stays the same.
2. `npm install globalstorage@git+https://github.com/metarhia/globalstorage.git#<commit>`,
   then put the branch name back in `package.json` and run `npm install`.
   Check that `package-lock.json` names the commit.
3. `npm run static` and commit the three bundles with the lockfile, in one
   commit. Never edit a bundle.
4. Run all suites. A new storage or wire format needs a line in
   `CHANGELOG.md`.
5. Update the version table and the copies in [libs/](../libs/README.md).

To try a library from a local folder without changing the repository, install
with `npm install --no-save ../globalstorage` and run `npm run static`; restore
with `npm ci` and `git checkout application/static`.

## Release

1. Choose the version ([docs/project/version-policy.md](../project/version-policy.md)). Set it in
   `package.json`, `package-lock.json` and `application/static/manifest.json`.
2. Raise `WORKER_CONTRACT` in `application/static/release-contract.js` if old
   tabs cannot work with the new worker.
3. Move `Unreleased` in `CHANGELOG.md` under the version and date.
4. All suites green; check the manual list in [testing.md](testing.md).
5. Merge, tag `v<version>`, deploy ([docs/operations/README.md](../operations/README.md)).

At start `server.js` hashes every shell file and writes
`application/static/.release-v<contract>.json`. Browsers see a new release
when that id changes. There is nothing to upload anywhere.

With a read-only static folder, create this file beforehand by starting the
server once from a writable copy.

## What ends up in the browser

All `.js`, `.css`, `.html`, `.png`, `.ico`, `.svg` files of
`application/static` and `manifest.json`. Type files (`.d.ts`) are served but not part of the
release. No minification: the code people run is the code in the repository.
