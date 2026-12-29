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

- A user name expires after 24 hours and names one device, also when the device
  watches a video. For guests, who watch without a served account, it names
  their [address](../../api/server.md#limits-by-address). The name is `guest-`
  and an HMAC of the address with the TURN secret, so it does not show the
  address and is never a device id.
- The node issues the temporary username and password to the browser.
  The browser keeps them in memory. The TURN secret stays on the node.
  The username includes the expiry, peer id and original lifetime in
  seconds. The relay rejects lifetimes above its maximum, even when less
  time remains. It uses the issue time to check revocations.
- Each name has at most 40 allocations on each listener, each with a limit of
  5 Mbit/s. Guests behind one address share them.
- When a device is removed from its account, or an administrator withdraws the
  account, the node revokes the credentials of the device, or of all devices
  of the account. TURN refuses them and closes their allocations.
- The node stores each revocation until the last credential it refuses expires,
  so a restart does not bring one back. A device whose account is accepted
  again gets a new credential.
- A device keeps its credential when it leaves one account while it is signed
  in as another account that the node serves.
- When a file link is withdrawn or an entry of an open chat is erased, the node
  ends the places of the guests who are watching through it. When this leaves
  no guest from an address in any room, the node revokes the credentials of the
  address. They stay valid while another guest from it is watching. Leaving a
  room by itself revokes nothing. A guest who joins after a revocation gets a
  new credential.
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
