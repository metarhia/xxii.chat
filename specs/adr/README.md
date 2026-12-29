# Decisions

Architecture decisions that are in force. Each page has the decision, the reason and what
follows from it. The text always describes the current state: when a decision changes, its page
is edited together with the code.

| Id                              | Decision                                                  |
| ------------------------------- | --------------------------------------------------------- |
| [001](001-responsibilities.md)  | Who does what: GlobalStorage, Metacom, Impress, XXII.chat |
| [002](002-storage-ownership.md) | One owner of a storage, protected by generations          |
| [003](003-records.md)           | Identity and strategies of records                        |
| [004](004-synchronization.md)   | Policies, conflicts, editing together                     |
| [005](005-authorization.md)     | Named categories and rights, callbacks that fail closed   |
| [006](006-transport.md)         | Negotiated protection that is never lowered silently      |
| [007](007-keys.md)              | Keys open by themselves, or by a password                 |
| [008](008-integrity.md)         | Hashes, signatures, audit, contracts                      |
| [009](009-services.md)          | Registration, limits, cancellation, shutdown              |
| [010](010-accounts.md)          | Accounts made of device keys, end-to-end encryption       |
| [011](011-calls.md)             | Calls without a media server, recording in the browser    |
| [012](012-interface.md)         | Custom elements, plain CSS, no border lines               |
| [013](013-formats.md)           | No migrations before version 1.0.0                        |
| [014](014-languages.md)         | Interface languages, catalogues, `Intl` formats           |

Decisions about a single feature are on its page in [features](../features/README.md).

## Changing a decision

A change of trust, authorization, approved behaviour, a new dependency or work in another repository
needs the architect before the code. Describe the problem, the mechanism, what stays guaranteed and what
is open. After the agreement change the page here, the specification and the code together.
