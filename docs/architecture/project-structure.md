# Project structure

Every file with its purpose: [repo-index.md](repo-index.md).

```text
xxii.chat/
├── server.js              start: hash the release files, run Impress
├── release-assets.js      the release list
├── application/
│   ├── api/<unit>/<method>.js    RPC methods, thin
│   ├── domain/<name>.js          server logic, one object per file
│   ├── domain/<name>.test.js     backend tests beside the code
│   ├── lib/                      small helpers for the server
│   ├── db/globalstorage/         open and close the server storage
│   ├── config/                   settings, `<name>.<MODE>.js` overrides
│   ├── schemas/                  entity descriptions, not used by the code
│   ├── cert/<name>/              TLS certificates, not in Git
│   ├── data/                     server data, not in Git
│   └── static/                   everything the browser loads
├── test/                         unit, browser and media tests, `run.js`
├── types/                        global types
├── docs/<module>/                how it works, how to run and change it
├── specs/<module>/               what it must do, contracts, decisions
├── AGENTS.md                     rules for AI agents and people
├── .agents/skills/<name>/        steps of frequent tasks for AI agents
└── log/                          logs, not in Git
```

## Layers and what may use what

```text
api  →  domain  →  lib, db.globalstorage, lib.shared → static (marked S)
screens (xxii-*)  →  app, controllers  →  worker units  →  services  →  storage, crypto
```

| From                 | May use                                           | Must not                                       |
| -------------------- | ------------------------------------------------- | ---------------------------------------------- |
| `api/`               | `domain`                                          | storage, crypto, rules of its own              |
| `domain/`            | other domains in functions, `db`, `lib`, `config` | other domains while the file loads             |
| Screens              | `app`, controllers, `view.js`                     | storage, keys                                  |
| Tab modules          | worker units over Metacom                         | the storage directly; only its I/O worker does |
| Worker services      | storage, crypto modules                           | the DOM, `localStorage`                        |
| Modules marked **S** | other modules marked **S**, Web Crypto            | DOM, `self`, `navigator`, Node.js modules      |

## Where to put something new

| You add                 | Put it                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| A server method         | `application/api/<unit>/<method>.js`, logic and test in `application/domain`                                          |
| A screen                | A custom element `xxii-<name>` in `application/static/<name>.js`, style in `default.css`                              |
| A setting               | `app-settings.js` or `call-settings.js`, its page `settings-<page>.js`, `personal-registry.js` if devices share it    |
| A stored record         | `application/static/storage-schema.js`, used by browser and node; what a node exchanges: `hosted-sync.js`             |
| A shared collection     | `personal-registry.js`, `personal-rules.js`, `personal-merge.js`                                                      |
| A worker method         | Its service, its `.d.ts`; see [specs/api/worker.md](../../specs/api/worker.md)                                        |
| A format that is signed | A module marked **S**, fixtures in `test/fixtures/multi-device`                                                       |
| A document              | `docs/<module>` or `specs/<module>`, and a line in the `README.md` of that folder                                     |
| An environment variable | `application/config`, the table in `README.md` and [docs/operations/configuration.md](../operations/configuration.md) |

## Names

- Files: `kebab-case.js`, types in `<name>.d.ts`, node logic tests
  `<name>-logic.js`.
- Elements: `xxii-<name>`. Storage locks and channels: `xxii:<name>` or
  `xxii-<name>`.
- Error codes: `family/reason`.
- Signature and hash domains: `xxii:<purpose>:<version>`.

## Not in Git

`application/data`, `*.pem`, `application/static/.release-v*.json`,
`.plan/` (papers of work in progress), `log/`, `node_modules/`. See `.gitignore` for the exact list.
