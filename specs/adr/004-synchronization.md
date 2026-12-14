# 004. Synchronization and conflicts

## Decision

- A collection has a policy: `local` (never sent), `snapshot` (the current state), or `history` (revisions).
  Mutable and immutable collections use `snapshot` by default, versioned ones `history`.
- A conflict is resolved by one of `automatic`, `manual`, `prefer-local`, `prefer-remote`, `prefer-authority`,
  `keep-both`, `custom`. The choice is remembered for the collection.
- Counters and sets are `g-counter`, `counter` and `or-set`.
- An edit of a versioned record is registered before it starts. Others see a reservation as a notice. It never
  blocks a write.

## Why

Devices work without a connection, so two changes of the same thing are normal. A lock across devices would stop
people who are not online; a notice helps and a visible conflict loses nothing.

## Consequences

- Both versions are kept until somebody or a rule decides.
- Settings > Sync conflicts lists what is open.
