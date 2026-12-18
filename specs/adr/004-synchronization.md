# 004. Synchronization and conflicts

## Decision

- A collection has a policy: `local` (never sent), `snapshot` (the current state), or `history` (revisions).
  Mutable and immutable collections use `snapshot` by default, versioned ones `history`.
- A conflict is resolved by one of `automatic`, `manual`, `prefer-local`, `prefer-remote`, `prefer-authority`,
  `keep-both`, `custom`. The choice is remembered for the collection.
- Counters and sets are `g-counter`, `counter` and `or-set`.
- Opening a description editor is local to the tab. The latest `about`
  entry supplies the group details. Only `members` entries carry the
  position of the previous roster in `prior`.

## Why

Devices can edit offline. Opening an editor cannot depend on reaching
the other devices.

## Consequences

- A versioned record keeps both versions until somebody or a rule decides.
- Saving a description can replace an edit made while the form was open.
- Settings > Sync conflicts lists what is open.
