# Network of a call

## ICE servers

`ice/servers({ host })` returns the list that a tab gives to WebRTC:

1. STUN of the node at `host`, port 3478.
2. TURN of the node over UDP, TCP, and TLS if a port for it is set. The node
   issues credentials only for a device announced through presence and only
   with `XXII_TURN_SECRET`.
3. Servers from `external` in `application/config/metaice.js`.

The name in the URLs is `host` from the configuration, otherwise the name in the
address bar. A TURN user name is `<expiry>:<device>`, and the password is an
HMAC of it, so the TURN thread needs no state of the application.

The tab discards its cached ICE list when the server connection changes.
New links and retries can then use a newly enabled TURN server. Existing
media links keep running during a signaling restart.

The client adds what the person chose in Settings > Network:

- **Public STUN**, off by default, because those servers see the address.
- **Own servers**: `stun:`, `stuns:`, `turn:`, `turns:` with a name and password.
- **Force relay**: media goes only through TURN, and others never see the
  address of this device.

Impress owns the STUN/TURN listener in the `rtc` group and
[metaice](../../../docs/libs/metaice.md) opens the UDP relays. Operators can
bind both to one local IP using `XXII_ICE_BIND_HOST` while keeping the API
on loopback. See [configuration](../../../docs/operations/configuration.md).

## Relay through a participant

When two participants cannot reach each other even with TURN, a third one who
has links to both passes their media on.

1. After three failures the endpoint with the lower id asks (`ask`) connected
   participants in the order of their ids.
2. A participant agrees (`assign`, to both) or refuses (`deny`) with `busy`,
   `not-linked`, `not-joined` or `no-sound`. It serves one pair at a time.
3. It forwards the microphone, and the screen or else the camera, in the two
   relay slots of its links: at most 640×360, 15 fps, 500 kbit/s. Sound of a
   screen is not forwarded.
4. The pair keeps trying to connect directly. When it succeeds, or somebody
   leaves, the relay ends (`release`). Either of the two can end it with `stop`.

To forward sound a browser must play it at volume zero. A device that cannot do
this, for example an iPhone, refuses and shows nothing. When only the browser's
autoplay rule is in the way, the person sees **enable sound**.

Tiles show "via" with the name of the relaying person, whose own statistics show
for whom they relay. The relaying browser can decode what it forwards: it is a
participant and receives that media anyway.
