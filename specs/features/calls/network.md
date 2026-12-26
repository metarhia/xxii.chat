# Network of a call

## ICE servers

`ice/servers({ host })` returns the list that a tab gives to WebRTC:

1. STUN of the node at `host`, port 3478.
2. TURN of the node over UDP, TCP, and TLS if a port for it is set. The node
   issues credentials only with `XXII_TURN_SECRET`: through `ice/servers` to
   accounts it serves, for a device announced through presence, and through
   `video/announce` to members of a video room.
3. Servers from `external` in `application/config/metaice.js`.

The name in the URLs is `host` from the configuration, otherwise the name in the
address bar. A TURN user name is `<expiry>:<device>`, and the password is an
HMAC of it. A viewer of a video without a served account has a
[name of its address](security.md#turn) in place of the device.

The TURN threads check a credential without the application, except for
[revoked ones](security.md#turn): the node sends them the whole list at start
and after every change. If a thread does not take the list, the node logs the
error and sends the list again after a minute.

The tab keeps the ICE list for a minute and discards it when the server
connection changes, so a call starts with a new TURN credential.
If the node gives no new list while the connection is up, the tab uses the
old one until ten minutes before its credential expires.
New links and retries can then use a newly enabled TURN server. Existing
media links on one node keep running during a signaling restart.

The client adds what the person chose in Settings > Network:

- **Public STUN**, off by default, because those servers see the address.
- **Own servers**: `stun:`, `stuns:`, `turn:`, `turns:` with a name and password.
- **Force relay**: media goes only through TURN, and others never see the
  address of this device.

With **Force relay**, a device without a TURN URL opens neither a mesh
nor a media link. STUN alone cannot relay traffic. Between nodes each
side gets `ice/servers` from its own node. Only the two participants
exchange media and neither can use a third participant as a relay.

The same choices apply to live streams over WHIP. With Force relay the
watch page reads files from the node and skips connections to viewers.
It also does this while an account's settings are loading. Guests without
an account use the defaults. Posters come from the file details.

Impress owns the STUN/TURN listener in the `rtc` group and
[metaice](../../../docs/libs/metaice.md) opens the UDP relays. Operators can
bind both to one local IP using `XXII_ICE_BIND_HOST` while keeping the API
on loopback. See [configuration](../../../docs/operations/configuration.md).

## Relay through a participant

When two participants cannot reach each other even with TURN, a third one who
has links to both passes their media on.

Media goes through a third person only when that person is a participant of
the same call, never through anybody else. A participant is an endpoint that
the node lists in `participants` of the call: not one in the lobby, not one
who left or was removed, and not one who never joined.

- Candidates are taken only from the participants that the asking endpoint
  knows, and only those it has a link with.
- The one who passes media on checks, by its own list of participants, that
  both ends and itself are participants. It stops as soon as one of them is
  no longer listed.
- An endpoint takes `assign` and relayed media only from a participant, and
  drops the route as soon as the relaying person is no longer listed.
- Relay messages go only over the links of the call. The node passes call
  signals only from a joined endpoint to a joined endpoint, so links exist
  only between participants.

1. After three failures the endpoint with the lower id asks (`ask`) connected
   participants in the order of their ids.
2. A participant agrees (`assign`, to both) or refuses (`deny`) with `busy`,
   `not-linked`, `not-joined` or `no-sound`. It serves one pair at a time.
   The other endpoint of the pair accepts `assign` only after its own link
   with the asking one has failed, and answers `stop` otherwise.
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
