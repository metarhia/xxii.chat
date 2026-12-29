# Call session

## Identity

- A call belongs to one chat, or to one direct conversation, and a chat has at
  most one call. A feed has none. There is no call without a chat: the tab
  starts calls only for the open chat, a ring or a link.
- The header offers the call button to those who may start or join: in a
  public chat without a call only to an account the node serves, in a
  group not to a reader unless a call is live. `call/forbidden` at the start
  says "Only people who may write in this chat start its call".
- An endpoint starts with the device id of the signed-in device. The node
  refuses an endpoint of another device, and a device without the
  `receive-call` permission.
- `host`, `cohosts` and `admins` are account ids. So the admin rights of a
  person hold on each of their devices.
- On reload the tab sends `call/leave` during `pagehide`. The Service Worker
  finishes the request even after the tab disconnects. If the node never
  receives it, the endpoint expires after 30 s of silence.

## Admission

| Policy           | Admin | With the link token | Others            |
| ---------------- | ----- | ------------------- | ----------------- |
| `open`           | joins | joins               | join              |
| `link` (default) | joins | joins               | wait in the lobby |
| `approval`       | joins | waits               | wait in the lobby |
| locked           | joins | `call/locked`       | `call/locked`     |

- A direct call admits only the two accounts of an accepted conversation, one
  endpoint for each. It has no lobby.
- A full call answers `call/full`. The lobby holds 20 endpoints.
- An account can host 3 calls at a time.
- The link is `/?call=<id>&t=<token>` with a random token of 128 bits. It is
  never stored in a record. Admins read it with `call/link` and can replace it,
  which makes the old link useless.

## Join

1. `call/start` registers the creator's endpoint and rings a direct contact.
   The creator stays in [pre-join](view.md#pre-join) while others can arrive.
   Roster updates alone never start a media connection from the preview.
2. Pressing **Join** in the preview or choosing audio or video with a nickname
   on a ring or live card sends `call/join`. A ring or card targets only its
   original call ID. An expired invitation cannot start another call. The
   answer gives the current state or puts the endpoint in the lobby. On
   admission the tab asks for ICE servers.
3. The endpoint that joined later offers a link to each endpoint that is
   already there; with equal times the greater endpoint string offers.
   Signaling passes the node through `call/signal`.
4. Local tracks are put into the slots, remote tracks appear in the view.
5. The tab sends `call/update` when its state changes, and `call/ping` each
   10 s.

The node checks the rights of the chat again right before an endpoint
enters, and again when a change of members came while it waited. A
`call/signal`, `call/update` or `call/ping` of a participant who no
longer reads the chat, or no longer writes a direct one, ends its place
with `call/removed` and gives `call/not-joined`.

`call/state` is sent whole after each change, with a growing `version`. A
client ignores an older one. A call ends when its last participant leaves or an
admin ends it.

## Ring

A direct call rings on all signed-in devices of the other person for 45 s. The
first answer, a decline or the end of time stops the ring everywhere. The caller
gets `accepted`, `declined` or `missed`; a call that was not answered leaves a
card with "call back".

## Direct calls between nodes

The caller signs in as a [guest](../chat/two-nodes.md#calls) on the
contact's node. `call/start` returns only `{ state }`. It binds the
caller to this connection, conversation, call and device endpoint.
`call/join` confirms that endpoint. Only one endpoint per account can
join. The guest can signal the answering endpoint, update its own
state, ping, leave or end this call. There is no lobby, invitation
link, handoff or restoration after disconnect.

The caller keeps the guest call through local `call/active` reloads.
If both people call, the smaller call id in ASCII order wins. Both
devices join it, even if the other ring stops while the start reply is
on its way. The losing caller ends the other card with `peak: 0`.
A decline or timeout leaves a missed call with `peak: 1`. The caller
sends the sealed `call` and `end` entries through the direct chat.

Either departure, a lost signaling connection, 30 seconds without an
endpoint heartbeat or loss of guest access ends the call.

## Move to another device

`call/handoff` lists own devices that are online and not in the call. With a
target the node sends it an offer that is valid for 30 s. The target joins with
the token of the offer, takes the place of the old endpoint, and the old one
gets `call/transferred`.

## Links

- A link has six slots, agreed once when it opens. Turning a microphone, camera
  or screen on and off replaces a track and needs no new negotiation.
- A link also has a data channel for [peer messages](#peer-messages).
- A failed link is opened again after 1, 2, 5, then each 10 s while both
  endpoints are in the call. The tile shows "reconnecting".
- After three failures the pair asks a participant to
  [relay](network.md#relay-through-a-participant).
- Each pair can buffer 256 signals for 30 s before a link exists. When the
  sender retries, the receiver uses the latest offer and its ICE candidates.
  A new offer with a different generation replaces a pending connection too.

## When the node restarts

On one node links and media continue. The host's tab calls `call/join`
with `resume: true` and the call's id, chat, host, start time and token.
The node creates the call again with the default policy and the others
join it. Only the host can restore a call.

## Peer messages

JSON on the data channel of a link, at most 4 KiB. Unknown types are ignored.

| Type       | Data                                                   | Use                                             |
| ---------- | ------------------------------------------------------ | ----------------------------------------------- |
| `hint`     | `slot`, `width`, `height`, `fps`, optional `audioOnly` | The largest size in which a slot is shown       |
| `reaction` | `emoji`                                                | A reaction that floats up from the tile         |
| `ping`     | `time`                                                 | Round trip for the statistics                   |
| `relay`    | `action`, `from`, `to`, and `reason` or `peer`         | [Relay](network.md#relay-through-a-participant) |

## Records in the chat

| Entity      | Fields                                                                 | Written                                          |
| ----------- | ---------------------------------------------------------------------- | ------------------------------------------------ |
| `call`      | `chat`, `host`, `nick`, `title`, `timestamp`, `ended`, `peak`, `names` | At the start, and when the call ends             |
| `recording` | `chat`, `call`, `author`, `nick`, `timestamp`, `stopped`               | By the person who records, at the start and stop |

They count as unread like messages. A recording record says only that somebody
recorded; it has no link to the file.

The host signs one `end` entry with the end time, the peak number of
participants and an array of names. Names follow the order in which the
host saw the participants. Two people can share a name. A comma in a
name stays part of that name. Only the screen formats the list.

## Limits

| Limit                     | Value                        |
| ------------------------- | ---------------------------- |
| Participants              | 8                            |
| Cameras, shared screens   | 6, 2 (`call/limit`)          |
| Signals per endpoint      | 100 per second, burst of 200 |
| Updates per endpoint      | 10 per second                |
| Signal size               | 64 KiB                       |
| Nick, call title, caption | 32, 64, 48 characters        |
