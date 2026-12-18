# 002. Ownership of a storage

## Decision

- A storage directory has one logical owner that may write.
- In the browser the Service Worker owns records and binaries. Dedicated workers, created by a page, only move
  bytes for it.
- On a node one Impress worker owns the directory. Other threads reach it by calls. One directory belongs to one
  process.
- The owner holds a lease of 120 s, renewed every 60 s, and has a generation. Each write checks the generation, so
  an owner that was replaced cannot write any more.
- Web Locks are never stolen. An expired lease allows an attempt to become the owner, it does not take the lock.
- A Service Worker that the browser has made redundant, after an update or an unregistration, gives the storage
  back and never opens it again. The browser may keep such a worker running, for example while DevTools is
  attached, and its lease would hold the next worker back.

## Why

A browser can stop a worker at any moment and run an old and a new one side by side. Time alone cannot show who
is the owner; the generation can.

## Consequences

- A write after a change of the owner fails with an error and is tried again by the new one.
- No code waits for a lock of another context while it holds one.
- GlobalStorage does not stop a second process on the same directory. The operator has to.
