# metaice

ICE servers for WebRTC: STUN and TURN servers and STUN protocol tools
for Node.js 22 and later, with no runtime dependencies. The package exports
`IceServer`, `iceServers`, `credentials`, `isPrivate`, `start`,
`protocols`, and the codec as `stun`.
Requiring the package and constructing a server open no sockets or timers.

## Install

```sh
npm install metaice
```

## STUN and TURN server

```js
'use strict';

const { IceServer } = require('metaice');

const main = async () => {
  const server = new IceServer({
    port: 3478,
    secret: process.env.TURN_SECRET ?? '',
  });
  await server.listen();
  console.log(server.ports);
  process.once('SIGINT', async () => {
    await server.close();
  });
};

main().catch(console.error);
```

`listen()` opens UDP4 on `listen`, UDP6 on `::` with `ipv6Only`, and TCP
on `listen`. The listeners share one port. With `port: 0`, UDP4 selects
the port and UDP6 and TCP bind that same port. If the selected port is
already in use, `listen()` closes the partial set and tries another port,
up to ten attempts. When `tlsPort` is nonzero, `listen()` also opens TLS
on `listen` and that port. `server.ports` reports `{ udp, tcp, tls }`.
`tls` is the bound TLS port, or zero when TLS is off. Both address families
must bind successfully. A final bind failure rejects `listen()` after
closing the listeners, connections and relays it opened, and logs a
warning through `console`. One server instance owns every socket and timer.

Binding responses carry the client's XOR-MAPPED-ADDRESS, SOFTWARE, and
FINGERPRINT. Unknown required attributes receive a `420` response with a
distinct UNKNOWN-ATTRIBUTES list and an empty reason phrase. Unknown
optional attributes are ignored; malformed packets and messages with more
than 64 attributes are dropped. The source of a UDP request may be forged,
so a `420` response larger than its UDP request is not sent.

TCP and TLS are streams. Each connection is buffered and cut into frames
in order: a STUN message is 20 bytes plus its length, and ChannelData is
4 bytes plus its length, padded up to a multiple of 4. Padding is not
payload. The server writes each response before it handles the next frame
on that connection, and does not read the socket in the meantime. UDP stays one datagram per message and does not pad
ChannelData. Outbound ChannelData on TCP and TLS is zero-padded; three
payload bytes occupy an 8-byte frame, and five occupy a 12-byte frame.
Closing the TCP or TLS connection deletes its allocation. TLS reads PEM
files from `tls.key` and `tls.cert`, relative to the working directory,
and uses the same framing as TCP.

A TCP or TLS connection beyond `maxConnections` is closed at once. So is
a connection beyond `connectionsPerAddress` connections without an
allocation from one IPv4 address or IPv6 /64. A connection stops counting
against its address while it has an allocation, so people behind one
shared address can still use every relay. A TLS connection counts from
the TCP accept, before its handshake. Under impress the limits apply to
each thread. An idle connection holds about 3 KB of JavaScript heap, under
12 KB of process memory and one file descriptor, so the default total
bounds idle connections at about 50 MB. A hostile one can make the server
hold one unfinished frame, up to 64 KiB, and the queue described below.
Lower `maxConnections` where this product is too much.

The server closes a TCP or TLS connection after a frame that is neither
STUN nor ChannelData. Whatever it sends, a connection without an
allocation closes 10 seconds after it was accepted or after its latest
request with valid credentials. A live allocation keeps the connection
open. A TLS handshake must finish within 5 seconds; under impress, impress
terminates TLS and the 10 seconds count from the handover.

While more than 256 KiB waits to be sent to the client, packets relayed to
it are dropped whole and counted in `dropped`, as TURN carries datagrams
that may be lost. Replies are never dropped. When a reply finds the queue
over this limit, the server handles no further frames of the connection and
relays nothing to it until the queue is empty. Data that the client sends to
its peers does not wait for a queue that only relayed packets fill.

An empty `secret` disables TURN while keeping STUN available. With a
secret, UDP, TCP, and TLS clients can Allocate and Refresh relays,
CreatePermission, ChannelBind, send Send indications and ChannelData, and
receive Data indications or ChannelData. Refresh with a zero lifetime
deletes the allocation. An Allocate repeated with the same transaction ID
and username receives the first response while the allocation exists,
including while the relay is still opening. Any other Allocate on the same
connection or source address receives 437. The server keeps no other
responses: a repeated Refresh, CreatePermission or ChannelBind is
processed again. A repeated Refresh with a zero lifetime receives 437,
which RFC 8656 tells the client to treat as success.

| Option                  | Default              | Meaning                                                                                     |
| ----------------------- | -------------------- | ------------------------------------------------------------------------------------------- |
| `listen`                | `'0.0.0.0'`          | UDP4, TCP, and TLS listener address                                                         |
| `port`                  | `3478`               | Shared UDP and TCP port; zero selects it                                                    |
| `publicAddress`         | `''`                 | Numeric address advertised for relays; empty selects a public interface, then a private one |
| `relayPorts`            | `[49160, 49359]`     | Inclusive UDP relay port range                                                              |
| `realm`                 | `'metaice'`          | Long-term authentication realm                                                              |
| `secret`                | `''`                 | Shared TURN REST secret; empty disables TURN                                                |
| `software`              | `'metaice'`          | SOFTWARE response attribute                                                                 |
| `credentialTtl`         | `86400`              | Credential lifetime in seconds, the same as for `credentials`                               |
| `allocationsPerPeer`    | `10`                 | Simultaneous allocations per credential peer                                                |
| `allocationLifetime`    | `[600, 3600]`        | Default/minimum and maximum allocation lifetime in seconds                                  |
| `permissionLifetime`    | `300`                | Peer IP permission lifetime in seconds                                                      |
| `channelLifetime`       | `600`                | Channel binding lifetime in seconds                                                         |
| `relayBitrate`          | `5000000`            | Shared sending/receiving token bucket in bits per second per allocation                     |
| `allowPrivatePeers`     | `false`              | Permit private and special peer addresses                                                   |
| `maxConnections`        | `4096`               | Simultaneous TCP and TLS connections                                                        |
| `connectionsPerAddress` | `32`                 | TCP and TLS connections without an allocation from one IPv4 address or IPv6 /64             |
| `console`               | `globalThis.console` | Logger with log, info, warn, debug, error                                                   |
| `tlsPort`               | `0`                  | TURN over TLS; zero disables it                                                             |
| `tls`                   | `null`               | `{ key, cert }` PEM paths relative to the working directory; required with `tlsPort`        |

The constructor throws for an option of a wrong type or out of range.
`relayPorts` and `allocationLifetime` are pairs of integers with
`1 <= first <= last`, up to 65535 for ports. `port` and `tlsPort` are
integers from 0 to 65535. Other numeric options are integers of at least 1.
`allowPrivatePeers` must be a boolean, so the string `'false'` is an error.
`publicAddress` must be an IP address or an empty string. `realm` and
`software` are shorter than 128 characters.

`host` and `external` from application options are ignored. The server
keeps a frozen copy of its options with `tls` and both ranges; create a new
server to change them. `console` is used as given.

`close()` closes every listener, accepted TCP connection, relay socket and
timer, and resolves after all close, including pending opens and relays
already being removed. Repeated calls share the same promise. Use a new
server instance after closing. `stats()` returns
`{ allocations, sent, received, dropped }`, summed over current
allocations. Traffic counts are payload bytes; `dropped` counts rate
limit and relay send failures, and packets dropped for a TCP or TLS client
that does not read. Allocation create/delete logs include the peer,
client/relay transports, byte counts and duration.

Open `port` for UDP and TCP and `relayPorts` for UDP in the firewall.
When TLS is enabled, also open `tlsPort` for TCP. Set `publicAddress`
when advertising an address outside the host, such as behind NAT. Keep
the secret outside source control and share it only
with the application issuing credentials. Nonces expire after ten minutes
and are bound to the client address and port. Authenticated replies carry
MESSAGE-INTEGRITY and FINGERPRINT. Attributes after MESSAGE-INTEGRITY
cannot change server state. Credentials, secrets and packet contents are
never logged.

By default, relays refuse loopback, private, carrier-grade NAT, link-local,
unspecified, multicast and reserved peers, and IPv6 forms of IPv4 addresses
that could reach them:

| Peers      | Refused ranges                                                                                                                                                                |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IPv4       | `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `224.0.0.0/4`, `240.0.0.0/4` |
| IPv6       | `::/96`, `::ffff:0:0/96`, `64:ff9b:1::/48`, `2001::/32`, `2002::/16`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8`                                                        |
| NAT64 IPv6 | `64:ff9b::/96` when its last 32 bits are a refused IPv4 address                                                                                                               |

A public IPv4 address in the NAT64 prefix stays reachable, so IPv6-only
hosts behind NAT64 can relay to it. CreatePermission and ChannelBind apply
this policy before they grant a permission, and every relayed packet, in
either direction, needs a live permission for its peer IP. Permissions
apply to peer IPs, and permission requests are atomic. CreatePermission
ignores the port of a peer, also port zero. Channels bind a peer IP and
port. Expired permissions and channels stop forwarding at once.
CreatePermission and ChannelBind together hold at most 1024 live
permissions for an allocation; a request that would add more receives 508.

Relays never carry clients to the listeners of the server itself.
ChannelBind receives 403 for such a peer, and Send indications to it are
dropped. CreatePermission succeeds, as it opens an IP and not a port. A
listener is any address of the host, loopback, `listen` or `publicAddress`
with `port`, `tlsPort`, a bound listener port, or the local port that the
client itself is connected to. The last one covers listeners that impress
owns. Addresses of the host are read for each allocation. Other ports of
these addresses stay reachable, so two clients of one server can meet
through their relays.

Each allocation has a one-second token bucket shared by both traffic
directions. Enable `allowPrivatePeers` only when those peers should be
reachable through your TURN server. `isPrivate(address)` exports the same
policy: it returns `true` for an address in a refused range or a non-IP
string and `false` for a public address.

### Revoking credentials

A credential is valid until its expiry, and the server keeps no list of those
it accepts. To end the access of a peer earlier, name it and the time:

```js
server.revoke([{ peer: 'peer-ada', time: Date.now() }]);
```

`revoke(revocations)` takes an array of `{ peer, time }`, with `time` in
milliseconds as `Date.now()` gives it. It refuses every credential issued to
the peer up to the second of `time` and closes the relays allocated with such
credentials, all before it returns. Their ports are free once the sockets have
closed. Packets that arrive later are dropped, and requests receive the 401
that a wrong password gets. A TCP or TLS connection that holds such a relay is
closed with everything queued in it. An invalid list throws and changes
nothing. A `time` outside the years 2001 to 5138 is invalid, so seconds or
microseconds by mistake are refused, while a clock that is years off works.

A credential issued later works, so a peer that is admitted again only needs a
new one. The username holds whole seconds: a credential issued in the second of
the revocation is refused too. To issue one at once, call `credentials` with
`now: Math.max(Date.now(), time + 1000)`.

The server finds the time of issue from the expiry and its own `credentialTtl`,
so issue credentials with the same value:

| `credentialTtl` of the issuer | Effect of a revocation                                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Longer than the server's      | Credentials issued within the difference before `time` stay valid until they expire, and their relays stay |
| Shorter than the server's     | New credentials of the peer are refused too, until the difference after `time` has passed                  |

After a change of `credentialTtl`, change the secret too.

Stop issuing credentials to the peer first, then take `time` from the clock
that issues them. A credential issued while that clock was ahead of `time`
stays valid until it expires: the clock was set back in between, or another
machine with a faster clock issued it. With several issuers, add their largest
clock difference to `time`. By its own clock the server decides when a
revocation is forgotten. If it jumps ahead by `credentialTtl` and back, the
revocations are lost and old credentials work again until the list is repeated.

The same list can be repeated at any time: a later `time` replaces an earlier
one, and relays of newer credentials stay. A revocation is forgotten
`credentialTtl` after its `time`, when the last credential it covers has
expired. Until then it is held in memory only, so the application keeps the
list for `credentialTtl` and gives it to every new server before `listen()`.
With several servers or threads, give it to each of them.

### Protocol deviations

| Deviation                                                                                                                | Effect                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Only MESSAGE-INTEGRITY with HMAC-SHA1 and an MD5 key. No MESSAGE-INTEGRITY-SHA256, USERHASH, PASSWORD-ALGORITHMS or DTLS | The mechanism of browsers and TURN REST credentials. Nonces carry no `obMatJos2` cookie, so clients do not expect RFC 8489 features       |
| DONT-FRAGMENT, EVEN-PORT and RESERVATION-TOKEN receive 420; a Send indication with DONT-FRAGMENT is dropped              | RFC 8656 asks for this without DF support, which Node.js lacks. Ports are not reserved or paired. Clients may retry without the attribute |
| ADDITIONAL-ADDRESS-FAMILY is ignored                                                                                     | A client receives one relay and asks for the second family with another allocation                                                        |
| FINGERPRINT is sent but not checked                                                                                      | The ports carry nothing else to tell apart, and MESSAGE-INTEGRITY protects requests                                                       |
| A UDP `420` larger than its request is not sent                                                                          | Prevents amplification; such a client times out                                                                                           |
| Teredo, 6to4 and private peers receive 403 unless `allowPrivatePeers` is set                                             | RFC 8656 forbids Teredo and 6to4 peers; `allowPrivatePeers` is for tests and closed networks                                              |
| Relay ports are assigned from the first free one                                                                         | Ports are predictable, so a peer is trusted by its permission and by the media encryption, not by the port                                |
| `permissionLifetime` and `channelLifetime` can differ from 300 and 600 seconds                                           | Clients refresh by the standard values, so shorter lifetimes interrupt them                                                               |

An unauthenticated UDP Allocate of 28 bytes receives a 401 of 92 bytes, or
120 for 56 with IP and UDP headers. The server has no limit of requests per
source, as a forged source would evade it or lock out its owner. Limit packet
rates in the firewall when needed.

## CLI

`metaice [config]` runs one server in the foreground.

| Argument | Options                                                                                   |
| -------- | ----------------------------------------------------------------------------------------- |
| none     | `IceServer` defaults                                                                      |
| `*.json` | Object from `JSON.parse`                                                                  |
| `*.js`   | CommonJS module that exports the options object and may read `process.env` for the secret |

Any other argument, a missing file, or a value that is not a plain object
prints the error and exits 1. After `listen()`, the process logs the bound
`{ udp, tcp, tls }` ports. `SIGINT` and `SIGTERM` call `close()` once and
exit 0 when delivered to the process. On Windows, use Ctrl+C to send
`SIGINT` from the terminal. Node's `kill('SIGTERM')` force-terminates
Windows processes. A second signal does not start another close. If
`close()` fails, the process prints the error and exits 1. A failed
`listen()` prints the error and exits 1.

The CLI cannot revoke credentials. Use `IceServer` or `start` for that, or
change the secret and start again, which ends all credentials.

```sh
metaice config/ice.js
```

## Running under impress

impress owns the listening ports. A server group lists `stun.turn`.
impress reads `metarhia.protocols` from this package without running it,
then calls `start(options, context)` on each thread of that group.
`protocols` is `['stun.turn', 'stun.nat-discovery']`.

```js
'use strict';

const { start } = require('metaice');

const context = {
  console,
  mode: 'server',
  protocols: ['stun.turn'],
  thread: { group: 'ice', index: 0, count: 1 },
};
const handler = await start(options, context);
handler.connection(socket, info);
handler.datagram(buffer, remote, socket);
handler.revoke([{ peer: 'peer-ada', time: Date.now() }]);
await handler.stop();
```

`context.thread` selects this handler. `start` does not bind, and the
return value is `{ connection, datagram, revoke, stop }`. `connection` takes
over a TCP stream whose TLS is already terminated (`info.tls` selects `tls` or
`tcp`) and resumes the socket after its listeners are attached. `info` is
`{ port, transport, tls, servername, alpn, remote }`. `datagram` dispatches
one UDP packet, returns nothing and replies with `socket.send`. `stop()`
closes accepted connections, relay sockets, and timers, then resolves. A
second `stop()` is safe. A connection that arrives later is destroyed.

`revoke(revocations)` is the method of the server described in
[Revoking credentials](#revoking-credentials). Each thread holds its own
allocations and revocations, so call it on every thread, and on a thread that
starts before its first packet. Without `stun.turn` it has no effect.

Set `port` and `tlsPort` to the ports that impress listens on, also because
`iceServers` advertises them. A thread learns the ports of its own clients,
but nothing tells it about a further port of another thread.

Without `stun.turn` in `context.protocols`, the handler answers Binding
and does not allocate. Each thread receives a contiguous slice of
`relayPorts` (default `[49160, 49359]`, 200 ports). Two threads receive
`[49160, 49259]` and `[49260, 49359]`. The first threads receive one extra
port when the count does not divide the range. Before splitting the range,
`start` rejects an invalid range or a thread count above the number of
ports. The sweep timer runs while TURN is on.

Without `context.thread`, `start` keeps the CLI behavior: it calls
`listen()`, logs `server.ports`, and returns `{ revoke, stop }`. This form can
revoke only once it listens. Call `revoke` at once for a list from before the
start: it also closes the relays opened meanwhile. To revoke before the first
packet, use `IceServer`.

## Browser ICE server list and credentials

```js
'use strict';

const { credentials, iceServers } = require('metaice');

const options = {
  name: 'turn.example.com',
  secret: process.env.TURN_SECRET ?? '',
  peer: 'peer-ada',
};
const servers = iceServers(options);
const identity = credentials(options);
```

`credentials({ secret, peer, credentialTtl, now })` returns
`{ username, credential, expiry }`. The username is `expiry:peer`, the
credential is base64 HMAC-SHA1 of that username, and `expiry` is Unix
seconds. `credentialTtl` defaults to 86400 seconds; `now` defaults to
`Date.now()` in milliseconds. Issue credentials in a trusted application
and pass only the returned username and credential to the browser.

`peer` must be a string of 1 to 128 characters from `A-Z`, `a-z`, `0-9`,
`_` and `-`. `credentials` throws for any other value, for an empty
`secret`, and for a `credentialTtl` or `now` that the server could not
accept in a username.

`iceServers({ name, port, tlsPort, secret, peer, credentialTtl, now })`
returns only a STUN entry when `secret` or `peer` is missing or empty.
With both set, it adds a TURN entry with UDP and TCP URLs and credentials,
or throws if `peer` is invalid. A nonzero `tlsPort` also adds a `turns:`
TCP URL. `port` defaults to 3478 and `tlsPort` to zero. Use a DNS name,
IPv4 address, or bracketed IPv6 address as `name`. The application chooses
the name and appends any external ICE entries. Only advertise transports
supported by the server you deploy.

## STUN codec

Create a Binding request with a 12-byte transaction ID and a fingerprint:

```js
'use strict';

const crypto = require('node:crypto');

const { stun } = require('metaice');

const transactionId = crypto.randomBytes(12);
const type = stun.typeOf(stun.METHODS.binding, 'request');
const packet = stun.encode({
  type,
  transactionId,
  attributes: [],
  fingerprint: true,
});
const message = stun.decode(packet);

if (message) {
  console.log(message.kind, message.method);
  console.log(stun.verifyFingerprint(packet, message));
}
```

`decode(buffer, maxAttributes)` returns `null` for non-STUN or malformed
packets and for messages with more than `maxAttributes` attributes, which
are unlimited by default. A decoded message has `type`, `method`, `kind`,
`length`, `transactionId`, and `attributes`. `kind` is `request`,
`indication`, `success`, or `error`; `length` is the body length from the
header. Attributes stay in wire order as `{ type, value, offset }`
records, including duplicates and unknown types. `offset` is the
attribute header's position in the packet. Transaction IDs and attribute
values are views into the input buffer.

`encode(options)` takes `type`, `transactionId`, and an array of
`{ type, value }` attributes. Values are buffers; the encoder adds zero
padding to a multiple of four bytes. Decoding also accepts nonzero
padding. Set `key` to a string or buffer to append MESSAGE-INTEGRITY,
and `fingerprint: true` to append FINGERPRINT after it. Both are optional.

Long-term authentication derives the HMAC key from a username, realm, and
password:

```js
const key = stun.longTermKey('ada', 'metaice', 'secret');
const packet = stun.encode({
  type: stun.typeOf(stun.METHODS.allocate, 'request'),
  transactionId: crypto.randomBytes(12),
  attributes: [],
  key,
  fingerprint: true,
});
const message = stun.decode(packet);

if (message) console.log(stun.verifyIntegrity(packet, message, key));
```

| API                                                       | Result                                                   |
| --------------------------------------------------------- | -------------------------------------------------------- |
| `METHODS`, `ATTRIBUTES`, `CLASSES`                        | Protocol method, attribute, and message class constants  |
| `typeOf(method, kind)`, `methodOf(type)`, `classOf(type)` | Message type conversions                                 |
| `paddedSize(size)`                                        | Size rounded up to a multiple of 4                       |
| `isStun(buffer)`                                          | Checks minimum header size, top bits, and magic cookie   |
| `decode(buffer, maxAttributes)`, `encode(options)`        | Decoded message or `null`, encoded buffer                |
| `find(message, type)`                                     | First matching attribute or `undefined`                  |
| `attribute(type, value)`                                  | Encoded attribute with header and padding                |
| `verifyIntegrity(buffer, message, key)`                   | Checks MESSAGE-INTEGRITY                                 |
| `verifyFingerprint(buffer, message)`                      | Checks the final FINGERPRINT attribute                   |
| `longTermKey(username, realm, password)`                  | MD5 long-term credential key                             |
| `readAddress(value, transactionId)`                       | Decoded XOR address with `family`, `address`, and `port` |
| `writeAddress(address, transactionId)`                    | Encoded IPv4 or IPv6 XOR address                         |
| `parseV4(address)`, `parseV6(address)`, `formatV6(bytes)` | Address byte conversions; IPv6 output uses eight groups  |
| `errorCode(code, reason)`                                 | Encoded ERROR-CODE attribute value                       |

`COOKIE`, `HEADER_SIZE`, `INTEGRITY_SIZE`, and `FINGERPRINT_SIZE` are also exported on `stun`. TypeScript declarations
describe the codec and its message, attribute, address, and options types.

## Development

```sh
npm install
npm test
```

| Command                           | Checks                                                          |
| --------------------------------- | --------------------------------------------------------------- |
| `npm run lint`                    | ESLint and Prettier                                             |
| `npm run fix`                     | Applies ESLint fixes and Prettier formatting                    |
| `npm run types`                   | TypeScript declarations                                         |
| `npm test`                        | Lint, declarations, and Node tests                              |
| `node --test test/stun.js`        | Codec tests only                                                |
| `node --test test/binding.js`     | UDP4, UDP6, TCP, and lifecycle tests                            |
| `node --test test/credentials.js` | REST credentials, nonces and ICE URLs                           |
| `node --test test/options.js`     | Option validation and ownership                                 |
| `node --test test/turn.js`        | TURN security, replay, lifetime and rate tests without sockets  |
| `node --test test/revocation.js`  | Rule, secrecy, expiry and validation of revocations             |
| `node --test test/turn-udp.js`    | Real UDP TURN protocol, relay and shutdown tests                |
| `node --test test/turn-tcp.js`    | TCP framing, padding, backlog, deadlines, closing, and TLS TURN |
| `node --test test/service.js`     | Service start, stop, and a require that does not listen         |
| `node --test test/provider.js`    | Provider sockets, relay slices, protocols, and relay shutdown   |
| `node --test test/cli.js`         | CLI Binding, graceful shutdown, and a taken port exit 1         |
| `npm run test:browser`            | Chrome relay over TURN UDP, then TCP                            |

The codec tests cover RFC 5769 request and IPv4/IPv6 response vectors,
space padding, unknown attributes, integrity and fingerprints, message
types, address round trips, and non-STUN inputs. CI runs on Node.js 22,
24, 25, and 26 on Linux, Windows, and macOS.

Binding tests cover IPv4 and IPv6 responses, required and optional
attributes, malformed input, fragmented and coalesced TCP requests,
idempotent shutdown with live clients, port reuse, and cleanup after a
partial bind failure. They bind port zero or a port reserved by the test
and await cleanup. Hosts without IPv6 test the listener rejection instead
of running the round trips.

TURN tests preserve the saved authentication, integrity coverage, private
address, replay, lifetime and rate cases. They also check pending and
repeated Allocate requests, a repeated Refresh with a zero lifetime, a
flood of requests that leaves other clients answered, the size of the 401
challenge, the table of refused peer ranges, a private peer refused on
every relay path, close races and current allocation stats without
sockets. UDP tests check real challenge/allocation, Send/Data, IP-only
permissions, channels in both directions, errors, quotas, occupied ports,
range exhaustion, Refresh, expiry, revocation of one of two peers, relay
cleanup and listener failure during a pending allocation. TCP tests check
the same protocol over a stream, ChannelData whose length is not a multiple of 4,
padding that is not delivered as payload, fragmented and coalesced frames,
allocation removal when the connection closes, a client that reads
neither relayed data nor replies, a flood behind a pending request, the
idle timeout with and without an
allocation, a frame of unknown kind, connection limits per address and in
total, and one Allocate plus ChannelData
round trip over TLS with a `node:tls` client. Provider tests drive the
same Binding, Allocate, and ChannelData path through `connection` and
`datagram` on TCP, an already-decrypted TLS socket, and UDP, and check
relay-port slices, disabled TURN, the connection limit per address, and
relay shutdown. `npm run test:browser`
serves a page on `127.0.0.1` and checks two relay-only peer connections:
a data channel message arrives, and the selected pair's local candidate
is `relay` on both sides, first over TURN UDP and then over TCP. Chrome
is `CHROME_BIN` or `/usr/bin/google-chrome`, launched with
`--allow-loopback-in-peer-connection`. Every socket fixture uses
port zero or selected free ports and awaits cleanup; relay ranges are
reserved by the tests.

## License

[MIT](LICENSE).
