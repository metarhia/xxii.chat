# 010. Accounts and encryption

## Decision

- An account is a set of device keys with a signed, linked history. Nodes hold no passwords and cannot take an account.
- One managing device changes the membership. Two histories are a conflict that stops changes until recovery; they
  are never joined by the application.
- Direct conversations, personal data and their files are encrypted from device to device. Channels and feeds are
  readable by the node that hosts them, and their records are signed.
- There is one cryptographic suite and one encoding. An unknown version is refused.
- Devices are linked by a secret in a QR code or link, or by digits that people compare.

Details: [account protocol](../features/accounts/protocol.md).

## Why

People should be able to change or lose a node and keep their account and contacts. One place that decides about
devices is simple to understand and needs no vote between devices that are offline. Channels are readable so that a
node can search, moderate and show them to newcomers.

## Consequences

- A lost managing device without a recovery code cannot be replaced.
- There is no forward secrecy: a chat key opens every entry sealed with it, an account key the account keys before it.
- The interface says which conversations the node can read.
