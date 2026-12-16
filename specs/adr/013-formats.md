# 013. Formats and versions

## Decision

- Before version 1.0.0 formats of storage, protocol and records can change between releases. There are no migrations
  and no layers for old versions.
- A storage or message in an unsupported format is refused with an explanation. It is never read by guessing.
- Node and browser of the same release belong together. A client of another protocol version is refused and updates
  itself.

## Why

While the design is still moving, each layer for old data would cost more than the data of a prototype is worth.

## Consequences

- An incompatible release says so in the [changelog](../../CHANGELOG.md), and its users start with an empty storage.
- Rules for version numbers: [version policy](../../docs/project/version-policy.md).
