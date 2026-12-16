# 009. Services, limits, shutdown

## Decision

- A service is registered with its name and the list of methods that can be called. Nothing is exposed because it
  exists.
- Each service has limits for calls at the same time, a queue and a time out.
- Each call has an `AbortSignal`. It is aborted when the caller cancels, the time is over or the connection closes.
- At shutdown a process stops taking calls, waits for running ones for a limited time, writes its data and then ends.

## Why

A node with one slow or hostile client has to stay usable for the others.

## Consequences

- A handler passes its signal to everything it waits for.
- A busy service answers with an error at once, and the client tries later.
- Values are on the page [configuration](../../docs/operations/configuration.md).
