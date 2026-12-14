# AI Agents Configuration

> Recommended instructions for AI agents working in this repository.

## Project Overview

- Stack: Node.js (most recent), Metarhia tech stack including [Impress](https://github.com/metarhia/impress): [Metacom](https://github.com/metarhia/metacom), Metaschema, Metautil, etc.
- Entry: `server.js` + static app in `application/static/` (PWA with Service Worker)
- Run: `node server`, static on `./application/static`, ports from `application/config/server.js`

## Codebase Layout

- `application/config/` - App configs for server, ports, cache, log, scale, sessions, etc.
- `application/domain/` - Business logic; object-literal modules, accessed as `domain.<name>.<method>`
- `application/schemas/` - Metarhia schema definitions (entities, types in `.types.js`)
- `application/static/` - Frontend: ES modules
- `application/api/` - Server-side API accessible with Metacom RPC
- `application/lib/` - Common backend libraries
- `test/` - Unit, browser and media tests, suites are listed in `test/run.js`
- `types/global.d.ts` - TypeScript declarations for tooling

## Conventions (Follow Existing Patterns)

- Follow common codebase style
  - Do not add comments, better make code self-descriptive but short and clear as well
  - Do not use jsdoc comments, we use .d.ts typings
- Server code: `application/**/*.js` except `application/static/*.js`
  - Module format: Object-literal export: `({ method1() {}, method2() {} })` do not use `'use strict'` (ESLint has `strict: 'off'`), `sourceType: 'module'`
  - Domain code (e.g. `domain/pairing.js`). Use `domain.<domain>.<method>` (e.g. `domain.presence.peerOf(client)`). State lives in the same object (e.g. `peers: new Map()`)
  - Config: Pure data objects in `config/*.js` (host, ports, timeouts, cors, etc.)
  - Schemas: Metarhia schema syntax: `'Type'`, `'?Type'` (optional), `{ many: 'Type' }`, `{ type: 'boolean', default: false }`, etc. See `application/schemas/` and `.types.js` for custom types (e.g. `datetime`, `json`, `ip`)
- Frontend code: `application/static/*.js`
  - Module format: ES modules (`import`/`export`)
  - Worker: `worker.js`
- Tests (`application/**/*.test.js`)
  - Format: Object with `name`, `options`, `async run(t)`. Use `t.test('description', async () => { ... })` and `node.assert` for assertions
- Style, alignment, tooling
  - Editor: LF, UTF-8, final newline, max 80 chars per line, trim trailing whitespace, 2 spaces for JS/TS/JSON/YML
  - Lint/format: ESLint (`eslint-config-metarhia`) + Prettier. Run `npm run lint` / `npm run fix` before committing
  - Types: `npm run types` (TypeScript check). Use `types/global.d.ts` and project types for editor support.

## Commands

| Command                      | Use                                         |
| ---------------------------- | ------------------------------------------- |
| `npm test`                   | Lint, format and types after each change    |
| `npm run fix`                | Fix lint and format                         |
| `npm run test:unit`          | Logic, shared modules                       |
| `npm run test:backend`       | `application/domain`, `api`, `config`, `db` |
| `npm run test:smoke`         | Start, Service Worker, releases             |
| `node --test test/<name>.js` | One unit, browser or media test file        |
| `npm run static`             | Browser bundles after a library update      |

## Easy to Break

- `globalstorage.js`, `metacom.js` and `metautil.js` in `application/static/` are generated: do not edit and do not read them, use `node_modules/<library>/lib`
- The Service Worker owns the browser storage. Tabs call its units and never open storage
- Modules loaded with `lib.shared.load()` run in the server too: no DOM, `self` or `navigator`. Restart the server after changing them
- API methods are `access: 'public'`: check `domain.auth` in the domain method
- Account, lock state and connection can change during `await`: check again before a write
- Formats that are signed or hashed are covered by `test/fixtures/multi-device`. Do not regenerate fixtures to make a test pass
- Raise `WORKER_CONTRACT` in `release-contract.js` when open tabs can not work with the new worker
- Put user content in `textContent`, never in `innerHTML`

## Documentation

| Need                                    | Read                                                               |
| --------------------------------------- | ------------------------------------------------------------------ |
| Where to look, work loop, which tests   | [docs/development/agents.md](docs/development/agents.md)           |
| Which file does what                    | [docs/architecture/repo-index.md](docs/architecture/repo-index.md) |
| How it works, how to run it             | [docs/](docs/README.md)                                            |
| What it must do, API, decisions         | [specs/](specs/README.md)                                          |
| Metacom, Impress, GlobalStorage, others | [docs/libs/](docs/libs/README.md)                                  |
| Steps of frequent tasks                 | `.agents/skills/`                                                  |

This file and `.agents/` are the only agent setup. `CLAUDE.md`, `GEMINI.md`, `.claude/skills` and `.cursor/skills` only refer to them: change the neutral files, not the references.

## Instructions for AI Agents

1. Match existing code style and alignment. Use the same naming/style as surrounding code.
2. Respect boundaries. Domain logic in `domain/`, schema definitions in `schemas/`, config in `config/`, static assets and client/worker code in `static/`.
3. Dependencies: do not add additional packages unless we directly ask you.
4. Make minimal reasonable number of commits, do not add co-authored tag to commits, do not push commits to remote
5. Ask before changing trust between devices and nodes, authorization, stored or wire formats.
6. Update the matching page in `docs/` or `specs/` together with the code. Pages describe only the current state. Plans, prompts, roadmaps and unpublished security findings are never committed: keep them in `.plan/`.
7. Stop only processes you started, by their id. A server and a browser of the user can be running.
