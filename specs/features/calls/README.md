# Calls, recording and studio

Audio and video calls between browsers, screen sharing, local recording with a
composed picture, an editor, and a studio with live streaming.

| Page                         | Contents                                                         |
| ---------------------------- | ---------------------------------------------------------------- |
| [session.md](session.md)     | Identity, admission, roles, liveness, links, peer messages       |
| [media.md](media.md)         | Capture, mirroring, bandwidth, speaking, codecs                  |
| [network.md](network.md)     | STUN and TURN servers, force relay, relay through a participant  |
| [view.md](view.md)           | Pre-join, layouts, tiles, controls, host actions, small windows  |
| [recording.md](recording.md) | Program, mixer, opt-out, formats, storage, solo capture, library |
| [editor.md](editor.md)       | Cutting, joining and converting recordings                       |
| [studio.md](studio.md)       | Scenes, backstage, branding, overlays, streaming over WHIP       |
| [security.md](security.md)   | Who may do what, privacy, limits against abuse                   |

Methods and events: [server API](../../api/server.md#call),
[events](../../api/events.md). Limits with environment variables:
[configuration](../../../docs/operations/configuration.md).

## Decisions

| Topic         | Decision                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| Topology      | Each browser connects to each other one. Up to 8 participants, 6 cameras and 2 shared screens                |
| Control       | The node keeps membership, roles and admission, and passes signaling. It never has the media                 |
| Where it runs | A call lives in the tab that shows it. Media cannot move between tabs; a call can move to another own device |
| NAT           | STUN and TURN of the node (`metaice`), servers of the user, and relay through a participant as the last way  |
| Admission     | Free, by link, or by approval of an admin                                                                    |
| Camera mirror | One setting. The picture is flipped once at capture, so everybody and the recording see the same             |
| Recording     | In the browser of the person who records. The program is composed and mixed there, nothing is uploaded       |
| Consent       | Everyone sees who records or streams and can opt out. Clients honour it, it cannot be enforced               |
| Streaming     | From the browser over WHIP. The node passes only signaling, and only when the media server has no CORS       |

## Terms

- **endpoint**: `<deviceId>:<random id of the tab>`, one tab in a call.
- **link**: the WebRTC connection between two endpoints of a call.
- **slot**: a fixed media lane of a link: `mic`, `camera`, `screen`,
  `screenAudio`, `relayAudio`, `relayVideo`.
- **host**: the account that started the call. **Co-host**: promoted by an
  admin. **Admin**: the host, co-hosts and the owner of the chat.
- **lobby**: endpoints that wait for an admin.
- **program**: the composed picture and sound that is recorded or streamed.
- **scene**: a saved setup of the program. **Stage** and **backstage**: in the
  program or not.

## Not supported

Recording or transcoding on the server, RTMP output, background blur, captions
made from speech, breakout rooms, calls for more than 8 people.

## Code

| Part               | Modules in `application/static` unless a path is given                                        |
| ------------------ | --------------------------------------------------------------------------------------------- |
| Server             | `application/domain/call.js`, `ice.js`, `stream.js`, `application/api/call`, `config/call.js` |
| Session and links  | `call.js`, `call-relay.js`, `relay-logic.js`                                                  |
| Media              | `media.js`, `mirror.js`, `clock.js`, `call-stats.js`                                          |
| View               | `stage.js`, `call-*.js`, `mini-call.js`, `pip-call.js`, `incoming-call.js`                    |
| Program, recording | `layout.js`, `compositor.js`, `mixer.js`, `recorder.js`, `recording-*.js`, `recordings*.js`   |
| Studio             | `studio*.js`, `streaming.js`, `stream-panel.js`, `whip.js`                                    |
