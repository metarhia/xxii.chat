# 005. Authorization

## Decision

- Access is granted for records and for binaries separately, with the rights `read`, `write` and `delete`.
  Synchronization has no right of its own: it needs the rights for what it moves.
- A callback allows only with exactly `true`. An error, another value, a missing answer or a closed connection denies.
- An unknown name of a right or a category is an error.
- The caller is taken from the authenticated connection. Rights are checked again after each wait and right before a
  write.

## Why

A forgotten rule has to show up as a refusal, not as access. Between a check and a write a device can be revoked.

## Consequences

- A new kind of data is not reachable until somebody writes a rule for it.
- Each private method of the node asks for the principal of the connection, not for an account id in its arguments.
