# Operations

This page is about deployment, data, TURN, monitoring and backup. Environment
variables and config files: [configuration.md](configuration.md).

## Sizes and ports

Run one process per data directory. The API thread owns storage.
`server.js` defaults the shared file worker pool to 64 threads. Plan disk
space for continuing history and files. TURN shares 5 Mbit/s per allocation
between both directions.

| Port                 | Protocol | Open when                            |
| -------------------- | -------- | ------------------------------------ |
| `XXII_PORT` 8000     | TCP      | web and signaling, or proxy upstream |
| `XXII_ICE_PORT` 3478 | UDP, TCP | calls between networks               |
| 49160 to 51159       | UDP      | TURN is on                           |

The relay range has 2,000 ports, one for each allocation: 8 devices in a full
call and 14 in a full video group take at most 22 x 40 = 880, and with TURN over
TLS each of the two listeners has 1,000. The 40 is a limit on each listener. A
served device has 40 of its own. Video viewers without a served account share 40
for each [address](../../specs/api/server.md#limits-by-address), so several of
them behind one address can run out of relays while the range still has free
ports.

## Install

Use Node.js 24 or later. Restrict access to the administrators until
[first start](#first-start) is complete.

```sh
git clone https://github.com/metarhia/xxii.chat.git /srv/xxii
cd /srv/xxii
npm ci --omit=dev
```

Example systemd unit. Set the user, paths and names for this host.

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
XXII_NODE_ACCESS=private
XXII_NODE_ADMINS=<comma-separated Person IDs>
XXII_TURN_SECRET=<long random text>
XXII_TURN_PUBLIC_ADDRESS=203.0.113.10
```

## HTTPS

Use HTTPS for the browser app. Local development can use HTTP on
localhost or a loopback address.

- **Direct**: `XXII_API_TLS=1`, `XXII_API_DOMAINS=chat.example.org`, and
  `key.pem` with `cert.pem` in a folder of `application/cert`, for example
  `application/cert/chat/`. Files directly in `application/cert` are not used.
  A replaced certificate is loaded without a restart.
- **Behind an HTTP proxy**, end TLS at the proxy and forward HTTP and
  WebSocket upgrades to the API with long read timeouts. If the proxy runs
  on the same host, keep the API on `XXII_BIND_HOST=127.0.0.1` and set
  `XXII_ICE_BIND_HOST` to the server's local IP for calls. Otherwise the
  STUN/TURN listener also stays on loopback. List the proxy addresses in
  `XXII_TRUSTED_PROXIES` and forward `X-Forwarded-For`.

The HTTP proxy handles signaling. Route UDP and TCP 3478 and UDP 49160–51159
to the ICE interface separately. Behind NAT, bind to the local IP and set
`XXII_TURN_PUBLIC_ADDRESS` to the public IP that forwards the relay ports.
The hostname sent to browsers must resolve to the STUN/TURN service.
If it differs from the web hostname, set `host` in
`application/config/metaice.js`.

Changing the web address changes the browser origin. People get an empty
app there because their data belongs to the old origin.

### Verify TURN

Check that the running service loads a nonempty `XXII_TURN_SECRET`. Keep
its value on the server. A device of a served account that has
announced its presence should receive TURN URLs from `ice/servers`.
STUN alone allows direct connections. TURN provides a relay when the
networks block them.

An error with the code `EPROVIDER` or `ETIMEOUT` in the log means that TURN
did not take the list of revoked credentials. The node sends it again every
minute until it succeeds.

An account taken from `XXII_NODE_ADMINS` that never asked for access keeps
its TURN credentials until they expire, up to 24 hours. Set a new
`XXII_TURN_SECRET` and restart to end them at once, with those of everybody.

After a restart, test a new call between devices on different networks.
Temporarily select **Settings → Network → Force relay** on both devices.
Open **More → View → Stats overlay**. Check for `relay / relay` and traffic
in both directions, then restore the previous settings. Existing media links
can survive a restart without using the new configuration.

## First start

1. Keep the final HTTPS origin accessible only to the administrators.
   Restrict the listener or proxy. `private` controls service and still
   allows sign-in. Set `origins` in `application/config/auth.js` to the
   origins used for sign-in.
2. List the administrators' account ids in `XXII_NODE_ADMINS`. If they
   need to create accounts here, start with access restricted, copy each
   **Person ID** from **Settings → Node access**, set the list and restart.
3. Have **every listed administrator sign in on their managing device**
   at this origin. Check the administration controls in **Node access**
   and open **Settings → Node history**. The configuration names accounts.
   For an account without a local list, the node checks the signed events
   its device brings and uses them to found that list. The list identifies
   the managing device. Later sign-ins use the stored list. Until the
   first sign-in nobody can add the administrator to a chat or group.
4. Compare the node identity fingerprint using the
   [operator instructions](../../README.md#sync) with the server stopped.
   Publish it where members can check it.
5. Set the intended access mode and restart if needed. Check administrator
   access again before opening the listener or proxy to other people.

Ordinary applicants send a note in **Node access**. The node keeps their
founding events with the request and uses them on acceptance. Administrators
can accept, refuse or withdraw service. They choose which open chats and
feeds appear in the catalogue with `chats/list`.

See [access and guest limits](configuration.md#access-to-the-node).

## Data

| Path                           | Content                                     | Backup   |
| ------------------------------ | ------------------------------------------- | -------- |
| `<XXII_DATA>/globalstorage`    | Chat lists, files, identity and period keys | yes      |
| `application/config`           | Your changes                                | yes      |
| `log/`                         | Logs of 100 days                            | optional |
| `application/static/release-*` | Written at start                            | no       |

**Back up** with the process stopped or use a file system snapshot.
Copy the whole `globalstorage` folder. Copying files one at a time while
the node is running can give an inconsistent backup.

**Restore** the whole folder before starting. Losing the identity key
makes every member review a changed node key.

The node signs one record for each five-minute period with entries. Keep
its versioned signing keys with the database. A device that remembers a
newer or conflicting record reports a finding under **Settings → Node
history**. If the node receives proof of a rollback, it stops closing
periods. After checking the restore, an administrator uses **Restart** on
that page to resume signing. Explain the restore to members. Each affected
person decides whether to **Trust the history as it is now**. Devices can
then resubmit their own missing signed entries.
See [signed history](../../specs/features/chat/signed-history.md).

If the clock is on hold, check the server and device clocks before using
**Confirm the clock**. This is separate from a rollback.

## Update

Stop the service. Install the chosen release and run `npm ci --omit=dev`
in its directory. Keep the data directory and configuration. Start the
service and check the logs. Read [the release notes](../../CHANGELOG.md)
for format changes before updating. Keep the backup if startup reports
unsupported storage metadata or damage.

Open tabs check for updates every 30 minutes. Busy tabs can defer a
reload. After a server restart the host can restore a call on one node.
A [call across nodes](../../specs/features/calls/session.md) ends when
the guest connection ends.

## Watch

There is no metrics endpoint. Useful signs:

| Check                     | What to look for                                       |
| ------------------------- | ------------------------------------------------------ |
| `GET /manifest.json`      | 200 and the expected `version`                         |
| `GET /release-v10.json`   | 200 with an id                                         |
| Log at start              | the storage opens, ports are listening, no stack trace |
| Disk under `XXII_DATA`    | keep space above the 1 GiB reserve                     |
| `chats/disk`, `blob/busy` | investigate free space or transfer load                |

Log files: `log/<date>-W<thread>.log`.

## Stop

On `SIGTERM` or `SIGINT` Impress stops admitting RPCs. The configured
grace period is 2.5 seconds and the shutdown timeout is 5 seconds. The
storage hook stops background work, closes the service and closes storage.
After a crash the storage recovers at the next start.

## Incident notes

1. Data may be exposed: stop the process, keep a copy of the folder and logs,
   then decide. The node holds sealed direct entries and readable open chats.
2. The identity key may be stolen: make a new data directory and import
   nothing from the old key store. Tell members to expect a changed key, with
   the new fingerprint over another channel.
3. Write down time, version and what was seen; report a defect of the software
   as in `SECURITY.md`.
