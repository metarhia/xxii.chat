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

- STUN always answers. TURN works only with a `secret`.
- Credentials: user name `<expiry>:<peer>`, password HMAC of it with the
  secret. The server stores nothing.
- Relays use UDP ports 49160 to 49359; behind NAT set the public address.
- Limits: 10 allocations for a peer, 5 Mbit/s for each, lifetime 10 to 60
  minutes.
- Relay to private addresses is refused, unless `allowPrivatePeers` is set
  for tests.

## Rules

- A credential costs the operator bandwidth: give it to signed-in devices.
- Change the secret to cancel all credentials at once.
- TURN sees addresses and volume, never media.

## Work on it

Repository `metarhia/metaice`, branch `main`, Node.js 22 or later. The browser
tests of XXII.chat use certificates from its test fixtures, so CI clones it
beside the checkout.
