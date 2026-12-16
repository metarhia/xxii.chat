# 001. Responsibilities

## Decision

| Part          | Responsible for                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------- |
| GlobalStorage | Records, files, indexes, queries, synchronization, conflicts, signatures, audit, encryption at rest |
| Metacom       | Calls, events, streams, reconnection, protection of connections, cancellation                       |
| Impress       | Threads, loading of the application, limits, registration of services, shutdown                     |
| metaice       | STUN, TURN and credentials                                                                          |
| XXII.chat     | Accounts, devices, trust, rights, encrypted conversations, calls, interface                         |

A mechanism moves from the application to a library only when something else uses it too. Product rules stay
in the application.

## Why

The libraries are used by other projects. A rule of one product inside them would limit the others, and the
same mechanism in two places would have to be corrected twice.

## Consequences

- A problem is corrected in the part that is responsible for it, and then the application takes the new version.
- Libraries get callbacks and options instead of knowledge about accounts, chats or calls.
- The application has no own transport, storage engine or job queue.
