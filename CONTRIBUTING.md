# Contributing

- [Issues](#issues)
- [Start](#start)
- [Pull Requests](#pull-requests)

## Issues

There are two reasons to open an issue:

- Bug report
- Feature request

For bug reports please describe the bug with a clear and concise description,
steps to reproduce the behavior, expected behavior, and provide OS, browser,
Node.js version and the version from Settings > About. Remove names, device
IDs and invitation links from screenshots and logs.

Report security problems as described in [SECURITY.md](SECURITY.md), not in
issues.

Please don't open an issue to ask questions. If you have a question, please
check out our support groups and channels for developers community:

- Channel for Metarhia community: https://t.me/metarhia
- Group for Metarhia technology stack community: https://t.me/metaserverless
- Group for NodeUA community: https://t.me/nodeua

## Start

You need Node.js 24 or later, Git and Google Chrome.

```sh
npm ci
node server
npm test
npm run test:unit
```

| Command                | What it does                                      |
| ---------------------- | ------------------------------------------------- |
| `npm test`             | Lint, format and types, runs no tests             |
| `npm run fix`          | Fix lint and format                               |
| `npm run test:unit`    | Logic tests in Node.js                            |
| `npm run test:backend` | Domain tests in a running server                  |
| `npm run test:smoke`   | Start, install and update in Chrome               |
| `npm run test:browser` | Chats, calls and devices in Chrome                |
| `npm run test:media`   | Recording, editor, studio and video in Chrome     |
| `npm run static`       | Copy browser bundles of libraries after an update |

Run one file with `node --test test/<name>.js`. Add a new test file to a suite
in `test/run.js`.

Rules for code are in [AGENTS.md](AGENTS.md), they are the same for people and
AI agents. A text on the screen goes to the catalogues of all languages, see
[docs/development/texts.md](docs/development/texts.md). How the application works is in [docs/](docs/README.md), what it must
do is in [specs/](specs/README.md).

## Pull Requests

Discuss first what changes trust between people, devices and nodes,
authorization, stored or wire formats, and what needs a new dependency.

Before open pull request please follow checklist:

- [ ] lint, format and types show no problems (`npm test`)
- [ ] tests of the changed area pass
- [ ] tests are added/updated for bug fixes and new features
- [ ] description of changes is added in CHANGELOG.md
- [ ] update .d.ts typings
- [ ] the matching page in `docs/` or `specs/` is updated
- [ ] `globalstorage.js`, `metacom.js` and `metautil.js` in
      `application/static` are not edited by hand
- [ ] a few complete commits without merge commits
