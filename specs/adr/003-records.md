# 003. Records

## Decision

- An id is a string of up to 1 024 bytes, compared exactly. File names come from its hash.
- The application builds the id from entity, scope and external id. The same three give the same record on each
  device.
- A collection has one strategy:

| Strategy    | Behaviour                                                      | Retention by default |
| ----------- | -------------------------------------------------------------- | -------------------- |
| `mutable`   | Fields merge, the last writer wins; counters and sets are CRDT | `state`              |
| `immutable` | Written once                                                   | `state`              |
| `versioned` | A graph of revisions; concurrent edits stay as two heads       | `full`               |

- Retention is one of `full`, `compact`, `bounded`, `state`. A peer that was away for more than 30 days gets a
  snapshot instead of changes.
- A query has an order only when it asks for one with `sort`. Pages use opaque cursors.

## Why

With an id from its content a record can be created on two devices without a question to a server. A strategy per
collection keeps history only where somebody needs it.

## Consequences

- Creating a record twice is harmless.
- Marks of deleted records stay, so that an old device cannot bring them back.
