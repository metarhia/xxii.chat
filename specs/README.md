# Specifications

What XXII.chat must do, the contracts between its parts, and why it is built
this way. How it works and how to run it is in [docs/](../docs/README.md).

| Folder                          | What is inside                                                 |
| ------------------------------- | -------------------------------------------------------------- |
| [product/](product/README.md)   | Vision, scope, user stories, acceptance criteria, quality, SLA |
| [api/](api/README.md)           | Server, worker and peer APIs, events, error codes              |
| [features/](features/README.md) | Accounts, chat, calls, interface                               |
| [adr/](adr/README.md)           | Decisions that are in force                                    |

## From an idea to code

1. A story in [product/user-stories.md](product/user-stories.md) with its
   check in [product/acceptance-criteria.md](product/acceptance-criteria.md).
2. A decision in [adr/](adr/README.md) when it changes trust, authorization,
   storage or the protocol.
3. The page of the feature in [features/](features/README.md).
4. The contract in [api/](api/README.md), together with the code.

A specification describes what the code does now. When behaviour changes, its
page changes in the same commit. Plans and papers of work in progress stay out
of Git, in `.plan/`.
