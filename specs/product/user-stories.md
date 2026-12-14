# User stories

Format: as a _role_, I want _something_, so that _reason_. The checks and
tests for each id are in [acceptance-criteria.md](acceptance-criteria.md).
All stories are implemented.

## Chat (CH)

| Id    | Story                                                                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------- |
| CH-01 | As a member, I want to read and write in a channel with no network, so that a bad connection does not stop me.      |
| CH-02 | As a member, I want replies to stay in time order and share a colour, so that I can follow several threads at once. |
| CH-03 | As a member, I want to quote a fragment of a message, so that my answer is clear.                                   |
| CH-04 | As a member, I want to edit and delete my own messages, so that I can fix mistakes.                                 |
| CH-05 | As a member, I want Markdown with highlighted code and tables, so that technical text is readable.                  |
| CH-06 | As a member, I want to vote in a message, so that a group can decide quickly.                                       |
| CH-07 | As a member, I want feeds with posts and replies, so that long texts do not drown in the chat.                      |
| CH-08 | As a member, I want to choose which channels this installation syncs, so that I do not store what I do not need.    |
| CH-09 | As a member, I want to be notified about direct messages, replies and mentions, so that I do not miss them.         |
| CH-10 | As a member, I want to search the open chat and jump to anything with `Ctrl+K`, so that I find things fast.         |
| CH-11 | As a member, I want voice and round video messages, so that I can answer without typing.                            |
| CH-12 | As a channel owner, I want to see who else edits a description, so that we do not overwrite each other.             |

## Direct messages and contacts (DM)

| Id    | Story                                                                                                               |
| ----- | ------------------------------------------------------------------------------------------------------------------- |
| DM-01 | As a person, I want to invite a contact with a link, so that nobody needs a phone number or email.                  |
| DM-02 | As a person, I want to accept, decline or block a request, so that strangers cannot write to me freely.             |
| DM-03 | As a person, I want direct messages to be readable only on our devices, so that the node operator cannot read them. |
| DM-04 | As a person, I want to see pending, relayed, delivered and read states, so that I know if my message arrived.       |
| DM-05 | As a person, I want messages to reach an offline contact later, so that we need not be online together.             |

## Devices and account (AC)

| Id    | Story                                                                                                                |
| ----- | -------------------------------------------------------------------------------------------------------------------- |
| AC-01 | As a person, I want to link a second device by QR, link, code or fingerprint, so that I use one account everywhere.  |
| AC-02 | As a person, I want settings, drafts, pins and read marks on all devices, so that I can continue where I stopped.    |
| AC-03 | As a person, I want to revoke a lost device, so that it stops receiving new data.                                    |
| AC-04 | As a person, I want an offline recovery package, so that losing my main device does not lose my account.             |
| AC-05 | As a person, I want to lock the app with a password, so that someone with my unlocked computer cannot read my chats. |
| AC-06 | As a person, I want to see how each connection is protected, so that I can decide what to say over it.               |
| AC-07 | As a person, I want to resolve a conflict between two edits, so that no version disappears silently.                 |
| AC-08 | As a person, I want to clear all local data, so that I can leave a shared computer clean.                            |

## Calls (CA)

| Id    | Story                                                                                                      |
| ----- | ---------------------------------------------------------------------------------------------------------- |
| CA-01 | As a member, I want to start a call in any chat, so that we can talk at once.                              |
| CA-02 | As a person, I want a direct call to ring on all my devices, so that I can answer on the nearest one.      |
| CA-03 | As a host, I want a lobby, a lock, and controls to mute or remove people, so that the call stays in order. |
| CA-04 | As a participant, I want to share a screen, raise a hand and react, so that a meeting works.               |
| CA-05 | As a participant behind a strict NAT, I want the call to use a relay, so that I can still join.            |
| CA-06 | As a person, I want to move a call to another of my devices, so that I can leave the desk.                 |
| CA-07 | As a participant, I want the call to survive a server restart, so that an update does not end the meeting. |

## Recording and streaming (RE)

| Id    | Story                                                                                                                |
| ----- | -------------------------------------------------------------------------------------------------------------------- |
| RE-01 | As a host, I want to record a composed picture locally, so that I do not upload raw video anywhere.                  |
| RE-02 | As a participant, I want to see who records and to opt out, so that I control my image and voice.                    |
| RE-03 | As a creator, I want to cut, join and export recordings in the app, so that I do not need an editor for simple work. |
| RE-04 | As a creator, I want scenes, overlays and a backstage, so that a stream looks prepared.                              |
| RE-05 | As a creator, I want to stream to services over WHIP, so that people can watch elsewhere.                            |
| RE-06 | As a creator, I want to share a video by link and let viewers pass it on, so that I do not need a video host.        |
| RE-07 | As a person, I want an interrupted recording to be recoverable, so that a crash does not cost the meeting.           |

## Node operator (OP)

| Id    | Story                                                                                                                            |
| ----- | -------------------------------------------------------------------------------------------------------------------------------- |
| OP-01 | As an operator, I want to start a node with one command, so that hosting is easy.                                                |
| OP-02 | As an operator, I want to choose which channels the node hosts, so that I am responsible only for those.                         |
| OP-03 | As an operator, I want the node to keep no private data by default, so that I hold less than I could leak.                       |
| OP-04 | As an operator, I want to keep encrypted private data for offline delivery when I choose to, so that members get messages later. |
| OP-05 | As an operator, I want my node to follow a parent node, so that a community can spread over several servers.                     |
| OP-06 | As an operator, I want to run STUN and TURN on the same machine, so that calls do not depend on third parties.                   |
| OP-07 | As an operator, I want clients to update by themselves and safely, so that I only restart the server.                            |

## Developer (DE)

| Id    | Story                                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------------------- |
| DE-01 | As a developer, I want to run the app and one test in minutes, so that I can contribute.                               |
| DE-02 | As a developer or an AI agent, I want to find the file for a feature from an index, so that I do not read 350 modules. |
| DE-03 | As a developer, I want each test file assigned to a suite, so that no test is forgotten in CI.                         |
