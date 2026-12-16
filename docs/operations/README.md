# Operations

This page is about deployment, data, TURN, monitoring and backup. Environment
variables and config files: [configuration.md](configuration.md).

## Sizes and ports

One process, one storage thread. A small virtual server (1 CPU, 1 GB) is
enough for a small community. TURN needs
bandwidth: up to 5 Mbit/s in and out for each relayed stream.

| Port                 | Protocol | Open when                             |
| -------------------- | -------- | ------------------------------------- |
| `XXII_PORT` 8000     | TCP      | always (or 443 on the proxy in front) |
| `XXII_ICE_PORT` 3478 | UDP, TCP | calls between networks                |
| 49160 to 49359       | UDP      | TURN is on                            |

## Install

```sh
git clone https://github.com/metarhia/xxii.chat.git /srv/xxii
cd /srv/xxii
npm ci --omit=dev
```

Example of a systemd unit. Adjust the user, paths and names; this text is an
example for adaptation.

```ini
[Unit]
Description=XXII.chat node
After=network-online.target

[Service]
User=xxii
WorkingDirectory=/srv/xxii
EnvironmentFile=/etc/xxii.env
ExecStart=/usr/bin/node server.js
Restart=on-failure
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
```

`/etc/xxii.env`, readable only by root:

```sh
XXII_PORT=8000
XXII_DATA=/var/lib/xxii
XXII_NODE_ORIGIN=https://chat.example.org
XXII_TURN_SECRET=<long random text>
XXII_TURN_PUBLIC_ADDRESS=203.0.113.10
```

## HTTPS

Service Workers need HTTPS on every address except localhost.

- **Direct**: `XXII_API_TLS=1`, `XXII_API_DOMAINS=chat.example.org`, and
  `key.pem` with `cert.pem` in a folder of `application/cert`, for example
  `application/cert/chat/`. Files directly in `application/cert` are not used.
  A replaced certificate is loaded without a restart.
- **Behind an HTTP proxy**, end TLS at the proxy and forward HTTP and
  WebSocket upgrades to the API with long read timeouts. If the proxy runs
  on the same host, keep the API on `XXII_BIND_HOST=127.0.0.1` and set
  `XXII_ICE_BIND_HOST` to the server's local IP for calls. Otherwise the
  STUN/TURN listener also stays on loopback.

The HTTP proxy handles signaling. Route UDP and TCP 3478 and UDP 49160–49359
to the ICE interface separately. Behind NAT, bind to the local IP and set
`XXII_TURN_PUBLIC_ADDRESS` to the public IP that forwards the relay ports.
The hostname sent to browsers must resolve to the STUN/TURN service.
If it differs from the web hostname, set `host` in
`application/config/metaice.js`.

Changing the web address changes the browser origin. People get an empty
app there because their data belongs to the old origin.

### Verify TURN

Check that the running service loads a nonempty `XXII_TURN_SECRET`. Keep
its value on the server. A connected device that has announced its presence
should receive TURN URLs from `ice/servers`. A STUN address alone allows
direct connections but provides no relay when the networks block them.

After a restart, test a new call between devices on different networks.
Temporarily select **Settings → Network → Force relay** on both devices.
Open **More → View → Stats overlay**. Check for `relay / relay` and traffic
in both directions, then restore the previous settings. Existing media links
can survive a restart without using the new configuration.

## First settings

1. Open the node, set a nickname, copy **Settings → Profile → Device ID**.
2. Put it into `operatorDeviceIds` in `application/config/hosting.js`, so that the list
   has only your own devices, and restart.
3. Create channels in the app; as an operator your new channels are hosted.
4. Read the node's key fingerprint (script in `README.md`, section "Sync") and
   publish it where members can compare it.

## Data

| Path                            | Content                                        | Backup   |
| ------------------------------- | ---------------------------------------------- | -------- |
| `<XXII_DATA>/globalstorage`     | Channels, files, ciphertext, node identity key | yes      |
| `application/config`            | Your changes                                   | yes      |
| `log/`                          | Logs of 100 days                               | optional |
| `application/static/.release-*` | Written at start                               | no       |

**Back up** with the process stopped, or from a file system snapshot: copy the
whole `globalstorage` folder. Copying a running storage file by file can give
an inconsistent copy.

**Restore** by putting the folder back before starting. Members' devices notice
that the node went back and send what it lost. Losing the identity key makes
every member review a changed node key.

Never point two processes at one data directory. Nothing prevents it, and it
damages the data.

## Update

```sh
git fetch && git checkout <version> && npm ci --omit=dev
systemctl restart xxii
```

Read `CHANGELOG.md` first: before 1.0.0 a storage format can change without
migration. The server then stops with "uses an unsupported format; remove it
to start fresh". Keep the old folder until you are sure; members' devices still
have the channels they selected.

Clients update by themselves within 30 minutes, or when someone presses the
version button. Calls in progress continue after a restart.

## Watch

There is no metrics endpoint. Useful signs:

| Check                         | Healthy                                                |
| ----------------------------- | ------------------------------------------------------ |
| `GET /manifest.json`          | 200 and the expected `version`                         |
| `GET /.release-v8.json`       | 200 with an id                                         |
| Log at start                  | the storage opens, ports are listening, no stack trace |
| Disk under `XXII_DATA`        | grows slowly; ciphertext is limited to 8 GiB per scope |
| Errors `protected/quota`, 503 | limits are reached                                     |

Log files: `log/<date>-W<thread>.log`.

## Stop

`SIGTERM` or `SIGINT`: new calls are refused, running ones get 2.5 s, storage
is closed, the process ends within 5 s. After a crash the storage recovers
at the next start.

## Node of nodes

A child node mirrors channels of a parent. On the parent:

```json
{
  "https://child.example.org": {
    "token": "<random>",
    "scopes": ["hosted:chat:general"]
  }
}
```

as `XXII_NODE_PEERS`; on the child `XXII_NODE_ORIGIN`, `XXII_PARENT_ORIGIN`,
`XXII_PARENT_TOKEN` and `XXII_PARENT_SCOPES`. Only scopes named on both sides
flow. Checkpoints and recovery after a restored parent: `README.md`, "Node
hosting".

## Incident notes

1. Data may be exposed: stop the process, keep a copy of the folder and logs,
   then decide. Members' private data is ciphertext; channels are not.
2. The identity key may be stolen: make a new data directory and import
   nothing from the old key store. Tell members to expect a changed key, with
   the new fingerprint over another channel.
3. Write down time, version and what was seen; report a defect of the software
   as in `SECURITY.md`.
