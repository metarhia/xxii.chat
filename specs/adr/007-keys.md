# 007. Keys on a device

## Decision

- Without a password the keys open when the application starts.
- With a password they are locked by a key that is derived from it. The application locks on request, after
  inactivity, after sleep, and on a restart.
- A locked application can receive encrypted data. It cannot read, sign or call.
- A PIN and biometric unlocking are not supported.

## Why

A chat should start without a question, and a person who shares a computer needs protection. A PIN is too short to
protect keys against somebody who has the files.

## Consequences

- Without a password the profile of the browser is as valuable as the keys.
- A forgotten password cannot be recovered; the way back is another device or the recovery code.
