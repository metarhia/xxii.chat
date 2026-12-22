# Guide for AI agents

Read [AGENTS.md](../../AGENTS.md) first: its rules win. This page adds
where to look, what breaks easily and how to check work. It is also a short
start for people.

## Agent files

Everything for agents is neutral: no rule lives in a file of one vendor.

| File                               | Role                                                 |
| ---------------------------------- | ---------------------------------------------------- |
| `AGENTS.md`                        | The rules. The only place to change them             |
| `docs/development/agents.md`       | This guide                                           |
| `.agents/skills/<name>/SKILL.md`   | Steps of a frequent task; they link to the documents |
| `CLAUDE.md`, `GEMINI.md`           | One line that includes `AGENTS.md`                   |
| `.claude/skills`, `.cursor/skills` | Symbolic links to `.agents/skills`                   |

A tool that reads `AGENTS.md` and `.agents/skills` itself needs no file. For
another tool add a reference of the same kind, never a copy. Personal settings
of a tool stay out of Git.

## Find the right place

| Question                   | Read                                                                                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What should it do?         | [specs/product/user-stories.md](../../specs/product/user-stories.md), [specs/product/acceptance-criteria.md](../../specs/product/acceptance-criteria.md) |
| Which file?                | [docs/architecture/repo-index.md](../architecture/repo-index.md), then the module's `.d.ts`, then the code                                               |
| Why is it like this?       | [specs/adr/README.md](../../specs/adr/README.md), then the page of the feature in [specs/features](../../specs/features/README.md)                       |
| How do the parts talk?     | [docs/architecture/README.md](../architecture/README.md), [specs/api/README.md](../../specs/api/README.md)                                               |
| What is stored?            | [docs/architecture/data-model.md](../architecture/data-model.md)                                                                                         |
| How does the library work? | [docs/libs/README.md](../libs/README.md), then `libs/reference/<lib>/`                                                                                   |
| Is it a known problem?     | [docs/project/defects.md](../project/defects.md)                                                                                                         |
| It does not run            | [troubleshooting.md](troubleshooting.md)                                                                                                                 |

Search `domain.js` and `default.css` for the method or class first. Do not open the generated
bundles `globalstorage.js`, `metacom.js`, `metautil.js` in
`application/static`; read the library's `lib/` in `node_modules`.

## Work loop

1. Find the story and the place. Read the module, its types and its tests.
2. If the change touches trust, authorization, a signed or stored format, or
   approved behaviour, stop and ask the architect.
3. Write the failing test on the cheapest level ([testing.md](testing.md)).
4. Change the code; keep `.js` and `.d.ts` together.
5. `npm run fix`, `npm test`, then the suite of the area.
6. Say what you ran, what passed and what you did not check.

| Changed                                     | Run at least                                                     |
| ------------------------------------------- | ---------------------------------------------------------------- |
| Any file                                    | `npm test`                                                       |
| A module marked S, `*-logic`                | `npm run test:unit`                                              |
| `application/domain`, `api`, `config`, `db` | `npm run test:backend`                                           |
| `worker*.js`, start, release                | `npm run test:smoke`                                             |
| A screen                                    | its file: `node --test test/<file>.js`                           |
| Calls, mesh                                 | `npm run test:unit`, then `test/calls.js` and the `call-*` files |
| Recording, editor, studio                   | its files in the media suite                                     |
| A library version                           | everything                                                       |

## Things that break easily

### Server

- Files in `application/domain`, `api`, `config` are **expressions**, usually
  `({ … })`, run in a sandbox. No `import`, no `module.exports`.
  Available names: `api`, `domain`, `lib`, `db`, `config`, `node` (Node.js
  modules), `npm` (packages), `metarhia`, `context`, `application`.
- Do not use another domain while a file loads; use it inside functions.
- Objects made in the sandbox have other prototypes. `canonical.js` refuses
  them as not plain. Pass strings and numbers into shared modules, or build the
  object there.
- `lib.shared.load()` keeps modules for the life of the process. After a
  change of a shared module restart the server.
- `access: 'public'` leaves sign-in to XXII.chat. Register the method's
  rule in `domain/admission.js`. Unknown methods are refused. Guest
  sessions go through `domain/guests.js` first. In the handler, check the
  current session and the rights for the requested operation.

### Service Worker

- It may stop at any time and start again. Persist pending entries and
  progress before relying on them after restart.
- All storage calls of tabs go through it. Do not open GlobalStorage in a tab.
- The account can change or lock during any `await`. Use the lease and the
  `signal`, and check again before a write.
- Never wait for another lock while holding one.
- Tabs of an old release may talk to a new worker: see `WORKER_CONTRACT`.

### Browser modules

- A module marked **S** in [docs/architecture/repo-index.md](../architecture/repo-index.md) runs on the server
  too.
- Signed formats are exact: change of a key name or order rule changes every id.
  The fixtures in `test/fixtures/multi-device` catch it. Do not regenerate
  them to make a test pass.
- Text from people goes into `textContent` only.
- `preferences.getItem()` is the settings store, not `localStorage`.

### Interface

- Separate elements by background color, not by 1 px borders.
- Every control works with keyboard and has an accessible name.
- Screen texts live in catalogues. English is the source. A new text
  gets a key; see [texts](texts.md).

## Style

- Single quotes, semicolons, 2 spaces, 80 columns. `npm run fix` does most.
- No comments and no JSDoc. Names explain; types are in `.d.ts`.
- `const` arrow functions; classes only where state and methods belong
  together. Short functions with named steps.
- No new packages. Look into `metautil` and Node.js first.

Examples worth copying: `application/domain/pairing.js` (limits, sessions,
cleanup), `application/static/conflict-service.js` (a worker unit),
`application/static/pick-bar.js` (an element), `test/stale-alert.js`
(a browser test).

## Commits

- Few commits, each a finished step with its tests. No merge commits.
- Title in the imperative, up to 72 characters; then a blank line and bullets
  that say what changed for the user or the system.
- No co-author lines. Do not push: people do.
- Look at `git status` before: other people's files, `.plan/` and data stay out.

## Processes

Start servers and browsers for tests only with the harness, on free ports. If
you start something yourself, set a time limit and stop it by its own process
id. Never `pkill node` or `pkill chrome`: the person's own server and browser
may be running.

## Answers the code will not tell you

| Question                                     | Answer                                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Why not `AsyncLocalStorage` for the context? | Decided against: context is passed explicitly                                                         |
| Why is the recovery of old formats missing?  | Before 1.0.0 there are no migrations ([docs/project/version-policy.md](../project/version-policy.md)) |
| Why sign public messages?                    | A reader can check the author of an entry received through a node or a peer                           |
| Why is a channel not encrypted?              | Open chats and feeds serve later readers. Direct chats and closed groups seal their content           |
| Why two message paths for one conversation?  | A peer receipt confirms direct delivery. Each home node stores the signed text independently          |
