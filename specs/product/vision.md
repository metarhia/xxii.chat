# Vision

## One sentence

XXII.chat is a chat with calls, files and recording that keeps your data on
your own devices, works without a server when it has to, and runs on servers
anyone can host.

## Problem

Mainstream messengers keep the history, the contacts and the account on one
company's servers. When the service is down, blocked or closed, people lose
both the connection and the history. Self-hosted chats fix the ownership but
bring back the central server: no server, no chat.

## What we do differently

1. **Local first.** Every installation holds its own database in the browser.
   Reading, writing, search and settings work offline; synchronization is a
   separate step that can happen later, through a node or directly.
2. **Any node will do.** A node is one Node.js process. People choose a node,
   can change it, and nodes can connect to a parent node.
3. **Peers count.** Devices that know each other exchange data over WebRTC
   when the node is away.
4. **Identity belongs to the person.** An account is a signed list of devices.
   No phone number, email or server registration.
5. **Private means encrypted end to end.** Direct messages, personal data and
   files are sealed on the device. A node can keep ciphertext for delivery, if
   its operator turns that on.
6. **One app for talking and producing.** Group calls, screen sharing, local
   recording, an editor and a live studio are part of the chat.
7. **Show the truth.** The interface says how a connection is protected, when
   a device is out of date, and when two edits conflict.

## Who it is for

| Person              | What they need                                                   |
| ------------------- | ---------------------------------------------------------------- |
| Member of a group   | Chat, feeds, files and calls that keep working on a bad network  |
| Person with devices | One account on a laptop and a phone, without a central account   |
| Host or creator     | Record, edit and stream a conversation without other tools       |
| Node operator       | Run a node for a community with little work and little data held |
| Metarhia developer  | A real product that proves the stack and shows how to use it     |

XXII.chat is also the reference application of the Metarhia stack: Impress,
Metacom, GlobalStorage and Metaschema are developed against its needs. See
[libs/](../../docs/libs/README.md).

## Principles for decisions

- Data loss is worse than a missing feature.
- Fail closed: an unclear permission is a refusal.
- No silent downgrade: if protection is lower than expected, say so or stop.
- Few dependencies, all of them ours or very small.
- Simple code over clever code; no migration layers while it is a prototype.

## How we judge success

There is no telemetry, so these are checked by hand and by tests:

- A new person sends the first message within a minute of opening a node.
- Two linked devices show the same conversation after any order of outages.
- A call of eight people with six cameras is usable on ordinary laptops.
- A node can be replaced without anyone losing an account or history.
- A new contributor runs the app and one test within fifteen minutes.

## Stage

Prototype, version 0.2.0. Storage formats and protocols may change without
migration. See [docs/project/version-policy.md](../../docs/project/version-policy.md).
