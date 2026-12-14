# Metawatch

Watches folders and reports changed files, joined in short groups.

Full text: [reference/metawatch/README.md](reference/metawatch/README.md),
types: [metawatch.d.ts](reference/metawatch/metawatch.d.ts).

## Role here

Impress watches `application` with it and loads changed files again: API,
domains, static files, certificates. `watch` in
`application/config/lifecycle.js` is the waiting time, 1 s.

## Rules

- A reload replaces a domain object: state in it (`rooms: new Map()`) starts
  empty. Restart the node after changes instead of trusting a reload while
  people use it.
- Modules of `lib.shared.load()` and configuration are not reloaded.
- Copying many files causes many reloads: update with the process stopped.
