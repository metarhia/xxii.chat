# 008. Integrity and audit

## Decision

- Content is named by SHA-256. Lists are covered by Merkle trees as in RFC 6962.
- Revisions and changes of versioned collections are signed.
- The node signs [period records](../features/chat/signed-history.md)
  over its entry lists. A device checks them against the history it kept.
- Contracts are trusted code that runs without a sandbox. Only the operator of a storage adds them.
- Indexes live in memory on a node and in IndexedDB in a browser. They are derived and can be rebuilt.

## Why

A copy from any peer can be checked without trust in the peer. Standard hashes and trees can be checked with other
tools as well.

## Consequences

- A file can come from a node, a device or a TURN relay, and wrong bytes are found at once.
- Losing the index costs time, not data.
