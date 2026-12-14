# Call session

## Identity

- A call belongs to one chat, or to one direct conversation, and a chat has at
  most one call. A feed has none.
- An endpoint starts with the device id of the signed-in device. The node
  refuses an endpoint of another device, and a device without the
  `receive-call` permission.
- `host`, `cohosts` and `admins` are account ids. So the admin rights of a
  person hold on each of their devices.
- A reload makes a new endpoint. The old one leaves with `pagehide`, or after
  30 s of silence.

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

1. The tab asks for ICE servers and opens the [pre-join](view.md#pre-join).
2. `call/start`, or `call/join`. The answer has the state, or says that the
   endpoint waits in the lobby.
3. The endpoint that joined later offers a link to each endpoint that is
   already there; with equal times the greater endpoint string offers.
   Signaling passes the node through `call/signal`.
4. Local tracks are put into the slots, remote tracks appear in the view.
5. The tab sends `call/update` when its state changes, and `call/ping` each
   10 s.

`call/state` is sent whole after each change, with a growing `version`. A
client ignores an older one. A call ends when its last participant leaves or an
admin ends it.

## Ring

A direct call rings on all signed-in devices of the other person for 45 s. The
first answer, a decline or the end of time stops the ring everywhere. The caller
gets `accepted`, `declined` or `missed`; a call that was not answered leaves a
card with "call back".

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
- Signals that arrive before a link exists are kept: 256 for 30 s.

## When the node restarts

Links and media continue. The host's tab calls `call/join` with `resume: true`
and the call's id, chat, host, start time and token; the node creates the call
again with the default policy, and the others join it. Only the host can restore
a call.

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

## Limits

| Limit                     | Value                        |
| ------------------------- | ---------------------------- |
| Participants              | 8                            |
| Cameras, shared screens   | 6, 2 (`call/limit`)          |
| Signals per endpoint      | 100 per second, burst of 200 |
| Updates per endpoint      | 10 per second                |
| Signal size               | 64 KiB                       |
| Nick, call title, caption | 32, 64, 48 characters        |
