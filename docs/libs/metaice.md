# metaice

STUN and TURN in JavaScript, so that calls between networks work without
another service.

Full text: [reference/metaice/README.md](reference/metaice/README.md), types:
[metaice.d.ts](reference/metaice/metaice.d.ts). Its place in
calls: [specs/features/calls/network.md](../../specs/features/calls/network.md).

## What XXII.chat uses

| Part                          | Use                                                              | Code                                                |
| ----------------------------- | ---------------------------------------------------------------- | --------------------------------------------------- |
| Protocol provider `stun.turn` | Impress listens on UDP and TCP of `XXII_ICE_PORT`                | `config/server.js` group `rtc`, `config/metaice.js` |
| `iceServers(options)`         | The list for browsers, with credentials of 24 hours for one peer | `application/domain/ice.js`                         |
| `isPrivate(address)`          | Refuse private addresses in the stream relay                     | `application/domain/stream.js`                      |

## How it behaves

Impress supplies UDP datagrams and TCP connections to the `stun.turn`
provider. The optional `turnTls` listener accepts TLS on loopback.
MetaIce uses UDP for the relay leg. The configured relay range is
49160–49359. The listeners share that range.

`video/announce` supplies ICE servers to a new member of a video room
after checking a file link or an open chat entry. It uses the room peer id.

`ice/servers` is for accounts the node serves. It uses `metaice.host` or a
valid host supplied by the browser, then adds `external` servers. Without
a host it returns just the external list. STUN needs no credential.
Built-in TURN requires both a secret and a peer id. The username
contains the expiry and peer id. Its password is an HMAC of that name.
The credential lasts 24 hours. Each person in a call across nodes asks
their own node for ICE servers.

XXII.chat sets a limit of 10 allocations per peer. Each allocation lasts
10 to 60 minutes per grant or refresh and shares 5 Mbit/s between the two
directions. The provider checks the peer address before granting a TURN
permission. Leave `allowPrivatePeers` off outside tests.

See [deployment and verification](../operations/README.md#verify-turn).

## Work on it

Repository `metarhia/metaice`, Node.js 22 or later. The application uses the
provider installed by npm. Browser CI also fetches the MetaIce repository.
