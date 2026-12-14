# Security of calls

## Who enforces what

| Control                     | By     | Note                                                                         |
| --------------------------- | ------ | ---------------------------------------------------------------------------- |
| Identity of an endpoint     | Node   | It must start with the device id of the signed-in connection                 |
| Admission, lock, removal    | Node   | Signals pass only between endpoints that have joined                         |
| Right to administer         | Node   | Host, co-hosts, owner of the chat                                            |
| Limits and rates            | Node   | [session.md](session.md#limits)                                              |
| Mute, stop camera or screen | Client | Requests. The client of the person obeys; unmuting always needs their click  |
| Opt-out of recording        | Client | The recording client leaves the person out. A changed client could ignore it |
| Link token                  | Node   | 128 random bits, replaced on request, not stored in records                  |

A call controls who gets media. It does not change who can read the chat.

## Privacy

- Media is encrypted between browsers with DTLS-SRTP. TURN passes encrypted
  packets and sees addresses and amounts.
- Participants of a direct link see each other's address. Force relay hides it.
- A participant who relays can decode the media, as any participant can.
- The node passes signaling without storing or logging it.
- Recordings stay in the browser of the person who made them until they share
  them.

## TURN

- A user name expires after 24 hours and names one device. A device has at most
  10 allocations, each with a limit of 5 Mbit/s.
- Private, loopback, link-local and multicast addresses are refused as peers, so
  TURN is not a way into the operator's network.

## Relay of WHIP signaling

`stream/whip` sends an offer to an address from the client, so it is limited:

- Only for an endpoint that is in the named call; 30 requests per minute.
- Only `https:`, no name or password in the address, no redirects, 10 s, 64 KiB.
- Private addresses are refused. The check is made on the address to which the
  socket connects, so a changing DNS answer does not help.
- Tokens and SDP are not logged or stored.

Two variables relax these rules for tests and local media servers:
`XXII_STREAM_ALLOW_HTTP` and `XXII_STREAM_ALLOW_PRIVATE`.
