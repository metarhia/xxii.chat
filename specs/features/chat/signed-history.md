# Signed history of a node

The node closes a period of 5 minutes when entries came in it and signs one
record of it with its period key: the root of a Merkle tree over all its
lists. The records make one chain numbered by `seq`; each links the one
before it and, by a skip link, an older one. The device keeps the newest
record it accepted and notices when the node changes the history it
signed. Node side:
[`periods` of the server API](../../api/server.md#periods-hashes-of-periods).
Code: `node-history.js` in the worker, `settings-periods.js` in the tabs.

## What the device keeps

For each node address it uses, the device keeps one chain:

- the storage the node runs: `replica` of the description the node signed,
  kept with the pinned identity of the node, so it is known offline;
- the newest version of the node's key that the key history endorsed at
  the last accepted comparison, with that public key;
- the highest key version in any key history it verified, even if the
  record comparison failed.
- the newest record of the node it accepted;
- the findings, at most 64 for each node, newest first.

Another address starts a chain of its own. The same address with another
storage is a new node. If the device has seen no verified key version or
signed record, it starts a new chain at once. Otherwise it reports a
`storage` finding and waits for the person to trust the node again.
Earlier findings stay open. Copies stay under the storage that gave them,
so the copies of two storages never mix. The same address and storage with
another key under the kept version is a finding.

## Comparing

After every connection and after each `periods/closed` the worker reads the
key history and the newest record of the node and, when it is newer than
the kept one, the path from it down to the kept one. It checks the pages
with `comparePeriodRecords` of GlobalStorage.

| Result                                                      | What happens                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------------ |
| `same`, `extends`                                           | The newest record is kept; nothing is shown                        |
| `conflict`: another record under a kept seq                 | A finding; the kept record stays; the node hears of it             |
| `rollback`: no record as new as the kept one, or none       | A finding; the kept record stays; the node hears of it             |
| A wrong signature                                           | A finding; the kept record stays                                   |
| A record or a key history of another storage                | A finding; the kept record stays                                   |
| A record that does not link to the one before it            | A finding; the kept record stays                                   |
| A record signed by a key version that does not sign its seq | A finding; the kept record stays                                   |
| Another key under the kept version, a version not endorsed  | A finding; the kept record stays                                   |
| `Unknown key version`                                       | The key history is read again and the records compared once more   |
| Another `unverifiable`, the node unreachable                | Tried again in 5 minutes; the same reason three times is a finding |

A node with honest code gives records that link each to the one before, all
of its own storage and signed by the key version of their seq. So these
refusals are findings at once.

The key history is checked by `verifyNodeKeys` from the kept version: every
link from it to a later version must be signed by both sides. On the first
contact the newest version is trusted. After each accepted comparison the
newest endorsed version is kept. The device passes the highest verified
version as `seen`. A history that ends below it is a finding. Only the
person's decision to trust the node again resets this value. A replaced
key can sign an older record only on a path from a newer version.

## Notice

A finding keeps its time, kind, reason and the record or message it is
about. The first tab that sees a new finding shows once: "This node changed
its history". The Node history page of the settings lists every finding;
a rollback says that the history of the node went back, for example after
it was restored from a copy.

After a `rollback` or a `conflict` the worker passes the kept record to the
node's `notice`, once. A record the node's key signed that it no longer
gives shows that it went back: the node closes no period until an
administrator restarts it. The node ignores a record that ends more than
one hour ahead of its clock.

## Messages

When a chat is opened, at most once a day for each chat and node, the
worker asks for the proof of the newest entry this device holds that the
kept record covers, and checks it with `verifyEntryProof` against the kept
record. When the proof names a different record, the worker refreshes
the head first. For an older proof it checks the path a page at a time
from the kept head to the proof's record, even across a key change. It passes
the whole entry with its salt and content. Only an erased entry can be
proven by its place alone. A proof for a different list, different
content or another record at the kept seq gives a finding.

An entry a device signs names the newest record that device accepted.
In a direct chat the proof covers either person's entry on this node.
Only a local author's `record` belongs to this chain. A guest's reference
is to the guest's own node and is skipped in the comparison below. When
the proof holds, the worker compares that record with the kept one by
`compareRecordReference`. A newer reference or a kept record signed by
a replaced key first requires a checked path from the current head. A
different record at the referenced seq is a finding `reference`. The node
showed the author's device and this one two histories.

"Check this message" in the menu of a message proves it at once and says
the result in plain words: the period of the record that covers the
message, for a deleted message that the node signed its place, a period
still open, a record this device does not have yet, a message the device
does not hold, no connection, or a changed history.

## Trusting the history again

A node restored from a backup has lost the records signed after the backup,
or signs other records under their seqs; every device then finds
`rollback` or `conflict`, and from then on accepts nothing from that node.
A device does not accept an administrator's restart by itself. While a
finding of the node in use stands, the settings page offers "Trust the
history as it is now". Its confirmation says that the history of the node
went back or changed, for example after a restore from a copy, that
trusting it is the person's choice, and to go on only if its administrator
told why. Then the worker reads the key and the newest record the node gives at
that moment and checks them alone: a record that fails its signature
refuses the request. It starts a new chain for the node: the newest
endorsed key version, this record, the time of the decision. The findings
stay with that time. Nothing starts a new chain without the person, except
a new storage where the device had no verified key version or record.

Until the person chooses, a shorter list leaves the copy alone. Another
entry at a kept position marks the list as rewritten. The confirmation
warns that messages from other people may disappear until their devices
send them again.

After trust, the worker compares each local head with the head or the
link at that position on the node. A matching prefix stays. For a shorter
or different list it scans the stored entries backwards in batches of 64
and looks up this device's signed operations on the node. It keeps the
missing ones in the outbox before removing the copy. A reconnect resumes
the pass for the same device, storage and chain. A list the account may
no longer read stays on the device.

The device takes the new positions, read marks, roster, pins, author
pictures and changes from the node's list. It keeps key material and
waiting entries. It sends the original signed texts in order. A refusal
leaves the item failed, including on a key or prior mismatch. Other
people's devices send their own entries.

The personal list follows the same rule for sets and removals. The worker
checks the living index again and opens its values even at reused positions.
A checkpoint describes a particular index. It is computed from the current
list, never copied onto a different history.

## Administrators

When the clock of the node moves more than a minute past the time that
passed, or the node starts more than a day after the time it saved, no
period closes until an administrator confirms the clock with the time of
their device. The settings page shows the clock and the trusted time, the
button to confirm, the confirmations kept by the node and the last check
of all its lists with its problems.

The keys of the present managing devices of the node's administrators
sign for them. When the page opens there, the device signs the versions of
the node's key it has not signed yet, so a new managing device signs them
all again. When the node stopped after a device showed that it went back,
the page says so and offers "Restart": the device signs that the node goes
on from its newest record. The device signs the latest of its own time,
the end of that record, the end of the record that stopped closes and the
previous restart time plus one millisecond.

## Cost

The node returns at most `periods.page` records per call. The worker
checks each page before fetching the next and keeps its last record to
verify the join. It saves the new head only after reaching the kept record.
Opening a chat triggers at most one proof check a day. Only recovery after
explicit trust walks the local chats and the entries of divergent copies.
