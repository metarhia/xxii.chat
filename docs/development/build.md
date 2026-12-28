# Build and release

There is no compile step. Browsers load the ES modules in
`application/static` as they are. "Building" means installing pinned
dependencies and, after a library update, copying three generated bundles.

## Requirements

| Tool          | Version                       | Needed for                                               |
| ------------- | ----------------------------- | -------------------------------------------------------- |
| Node.js       | 24 or later                   | everything                                               |
| npm           | CI uses 11.21.3 on Node.js 25 | installing Git dependencies (`.npmrc`: `allow-git=root`) |
| Git           | any                           | six dependencies come from GitHub                        |
| Google Chrome | current                       | browser and media tests                                  |
| openssl       | any                           | TLS tests and a local certificate                        |
| FFmpeg        | optional                      | remux and studio media checks                            |

Linux is tested. Other systems may work.

## First run

```sh
git clone https://github.com/metarhia/xxii.chat.git
cd xxii.chat
npm ci
XXII_BIND_HOST=127.0.0.1 node server
```

Open `http://127.0.0.1:8000/`. A new node defaults to private. Copy
**Person ID** from **Settings → Node access**, stop with Ctrl+C and
restart with that account listed in `XXII_NODE_ADMINS`. Sign in on the
managing device. See [first start](../operations/README.md#first-start).

Use another browser profile for a second account. A second node needs
different ports and a separate data directory. For a cross-node
invitation use HTTPS origins. See the setup in `test/two-nodes-browser.js`.

## Commands

| Command                | What it does                                          |
| ---------------------- | ----------------------------------------------------- |
| `npm test`             | ESLint, Prettier and TypeScript checks. Runs no tests |
| `npm run fix`          | Fix lint and format                                   |
| `npm run types`        | TypeScript only                                       |
| `npm run test:unit`    | Logic tests                                           |
| `npm run test:backend` | Domain tests inside a real server                     |
| `npm run test:smoke`   | Start, install and update in Chrome                   |
| `npm run test:browser` | Chat, calls, devices in Chrome                        |
| `npm run test:media`   | Recording, editor, studio, video in Chrome            |
| `npm run static`       | Copy library bundles into `application/static`        |

See [testing.md](testing.md) to run one file.

## Continuous integration

`.github/workflows/test.yml` runs on each pull request: smoke, then unit and
`npm test` on Node.js 24 and 25, then backend on both, then four browser and
two media shards. A failure cancels the other shards of that same job.
Before smoke tests, CI copies the three installed browser bundles and
checks them against Git. Browser tests use the MetaIce revision installed
from the lockfile.

## Update a library

`metacom`, `impress`, `globalstorage`, `metaice`, `metaschema` and
`metautil` are Git dependencies. The branch is in `package.json`, the exact
commit in `package-lock.json`. All libraries share the
[one Metautil](../libs/metautil.md#one-copy) of `overrides`.

1. Merge the library change into its main branch first, as a fast-forward or
   with "Rebase and merge". Both keep the history free of merge commits.
   "Rebase and merge" creates new commit ids, so take `<commit>` below from
   the main branch.
2. `npm install globalstorage@git+https://github.com/metarhia/globalstorage.git#<commit>`,
   then put the branch name back in `package.json` and run `npm install`.
   Check that `package-lock.json` names the commit.
3. `npm run static` and commit the three bundles with the lockfile, in one
   commit. Never edit a bundle.
4. Run all suites. A new storage or wire format needs a line in
   `CHANGELOG.md`.
5. Update the version table and the copies in [libs/](../libs/README.md).

To try local library sources, use a separate copy of the application.
Install the candidate there and rebuild the browser bundles there.
Check which packages the application and Impress resolve. A local
installation and the [reference copies](../libs/README.md) can differ
from a clean install of the lockfile.

## Release

1. Choose the version ([docs/project/version-policy.md](../project/version-policy.md)). Set it in
   `package.json`, `package-lock.json` and `application/static/manifest.json`.
2. Raise `WORKER_CONTRACT` in `application/static/release-contract.js` if old
   tabs cannot work with the new worker.
3. Move `Unreleased` in `CHANGELOG.md` under the version and date.
4. All suites green; check the manual list in [testing.md](testing.md).
5. Merge, tag `v<version>`, deploy ([docs/operations/README.md](../operations/README.md)).

At start `server.js` hashes every shell file and writes
`application/static/release-v<contract>.json`. Browsers see a new release
when that id changes. There is nothing to upload anywhere.

With a read-only static folder, create this file beforehand by starting the
server once from a writable copy.

## What ends up in the browser

Top-level `.js`, `.css`, `.html`, `.png`, `.ico`, `.svg` files of
`application/static` and `manifest.json`. Type files (`.d.ts`) are served but not part of the
release. No minification: the code people run is the code in the repository.
