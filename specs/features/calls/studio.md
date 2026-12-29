# Studio and streaming

The studio turns the [program](recording.md#program) into a show with scenes,
branding and overlays. It belongs to the tab that records or streams; only the
stage is shared with the call.

## Stage and backstage

- Admins move people with the host action `stage`. `joinBackstage` puts new people
  backstage; the host and co-hosts always start on stage.
- People backstage are seen and heard in the call, but their camera, screen and
  sound are not in the program, with the studio on or off.
- Everybody sees who is backstage, and a moved person gets a notice.

## Scenes

| Field        | Meaning                                                               |
| ------------ | --------------------------------------------------------------------- |
| `type`       | `live`, `countdown`, `intermission`                                   |
| `program`    | The options of the program for this scene                             |
| `background` | Colour or image                                                       |
| `overlays`   | Which of `logo`, `banner`, `ticker`, `lowerThird`, `comment` it shows |
| `text`       | Title of a countdown or intermission                                  |
| `minutes`    | Length of a countdown, 1 to 60                                        |
| `music`      | A sound file that loops                                               |

- Built in: Starting soon (countdown of 5 minutes), Live, Be right back, Ending.
  All of them can be changed or deleted.
- A change of scene is a cut or a fade of 300 ms. A countdown stays at zero. In a
  countdown or intermission only the music of the scene is heard.
- Music fades for one second when the track changes, and continues when the next
  scene has the same one.

## Branding and overlays

- Accent, text and chip colour, the font (Fira Code or the system font), the style
  of name chips (`block`, `bubble`, `bar`), and a logo in one of four corners, 48 to
  192 pixels at 1080p.
- **Banner**: one of the saved texts. **Ticker**: a running line.
- **Lower third**: nick and title of one person on stage. The title comes from
  Settings > Profile, up to 48 characters.
- **Comment**: a chat message with the author's nick, up to 280 characters in four
  lines, chosen with **Show on screen**.
- **Clip**: one local video, in full frame or as a shared screen. Its sound goes to
  the program and not to the call.

## Storage

Scenes, branding, texts and music volume are the entity `local-studio-settings`,
files are `local-studio-asset`, both only on this installation. Limits: image 10 MB,
sound 50 MB, video 200 MB. A deleted file disappears from scenes and branding. A
save names the revision it is based on, so two tabs do not overwrite each other.

## Streaming over WHIP

**Go live** sends the program to media servers with WHIP (RFC 9725). It works with
the studio on or off, only during a call, to at most two destinations at once.

A destination has a name, an `https:` address (`http:` only for this computer), a
token and a bitrate from 1 to 20 Mbit/s, 6 by default. It is kept on this
installation; the token never goes to other people in the call.

1. The call is told first. If that fails, the stream does not start and the
   person sees why.
2. An own WebRTC connection per destination, sending one video and one audio track.
   H.264 and Opus are preferred. It uses the ICE servers and Force relay of the
   call ([network.md](network.md)).
3. The offer is sent after ICE gathering with `POST` and the token. There is no
   trickle ICE.
4. The answer comes with the address of the session, relative to the address
   that answered after redirects. At the end it gets `DELETE`, also when the call
   ends or the page closes. The token goes with it, unless a redirect to another
   origin answered the offer.
5. If the browser cannot reach the server because it has no CORS headers, the
   signaling goes through `stream/whip` on the node for the rest of the stream.
   Media still goes directly. A stream of this kind cannot be deleted when the page
   closes; the media server notices that the connection ended.

| Event                                                                 | Reaction                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------ |
| Status 408, 429 or 5xx, no network, time out, connection lost for 5 s | Try again after 2, 5, then 10 s; stop after 5 failures |
| Another status, a refused address or token                            | Stop at once with the reason                           |
| Little bandwidth or CPU, loss above 5 %, below 20 frames per second   | A warning beside the bitrate                           |

When the mixer stops for a moment on a slow device, `live-sound.js` sends silence while
the hole lasts, in a worker, so that a busy page does not disturb the stream. Without
it a viewer hears the sound up to the length of the hole later than its picture, for
about 20 s.

- A hole is measured as in a [recording](recording.md#sound), but only 100 ms are waited
  for late sound. An audio device that delivers in larger batches makes this longer, up
  to 200 ms: the usual time between batches is learned while the stream runs.
- Sound that comes after its silence was sent is dropped, also when it comes in parts.
- After a sleep one second of silence is sent at most.
- In browsers without `MediaStreamTrackProcessor` and `MediaStreamTrackGenerator` for
  sound, and if the worker does not start or fails, the sound of the mixer is sent as it
  is. If the connection refuses that track, the stream starts again as after a lost
  connection.

While somebody streams, everyone in the call sees `● LIVE` and can opt out as with a
recording. Limits of the relay: [security.md](security.md#relay-of-whip-signaling).
