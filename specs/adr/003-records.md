# 003. Records

## Decision

- Each distinct application object has a globally unique ID across chats,
  devices and replicas. Updates and replicas of the same object keep its ID.
  The producer chooses the format and generation method and is responsible
  for collision risk. Consumers may treat the ID as opaque.
- XXII.chat builds the GlobalStorage record ID from entity, scope and
  external ID. The resulting storage key is a string of up to 1 024 bytes,
  compared exactly. File names come from its hash.
- A collection has one strategy:

| Strategy    | Behaviour                                                      | Retention by default |
| ----------- | -------------------------------------------------------------- | -------------------- |
| `mutable`   | Fields merge, the last writer wins; counters and sets are CRDT | `state`              |
| `immutable` | Written once                                                   | `state`              |
| `versioned` | A graph of revisions; concurrent edits stay as two heads       | `full`               |

- Retention is one of `full`, `compact`, `bounded`, `state`. A peer that was away for more than 30 days gets a
  snapshot instead of changes.
- A storage query requests an order with `sort`. The worker's
  [chat query](../api/worker.md#data-units) orders records by external ID.

## Why

Devices can create objects offline. A deterministic storage key lets
replicas locate the same record. A strategy per collection keeps history
only where somebody needs it.

## Consequences

- Distinct messages with the same ID in different chats are a collision.
  The tab can index messages by ID and the worker can continue from one ID.
- An ID grants no access. Each read still checks scope and permissions.
- Marks of deleted records stay, so that an old device cannot bring them back.
