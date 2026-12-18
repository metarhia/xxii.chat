# Recording

A recording is made in the browser of the person who wants it. The program is
composed on a canvas, mixed with Web Audio, encoded by `MediaRecorder` and stored
in GlobalStorage. The node never gets it.

```text
tracks ─┬─ layout.js → compositor.js → canvas track ─┐
        └─ mixer.js ───────────────→ audio track ────┴─ recorder.js → worker → storage
                                                      └─ whip.js (live stream)
```

A tab has one program. A recording and a [stream](studio.md#streaming-over-whip)
use the same one and can run together.

## Program

A change applies to the next frame. Only the quality is fixed while recording.

| Option                 | Values                                                                    | Default          |
| ---------------------- | ------------------------------------------------------------------------- | ---------------- |
| `people`               | `speaker`, `speakers`, `grid`, `pinned`                                   | `speakers`       |
| `maxSpeakers`          | 1 to 6                                                                    | 4                |
| `screen`               | `off`, `screen`, `screenSpeaker`, `screenSpeakers`                        | `screenSpeakers` |
| `placement`            | `strip` (beside the screen), `bubble` (on top of it)                      | `strip`          |
| Camera picture         | size S, M, L, XL; shape 16:9, 1:1, 9:16, circle; position                 |                  |
| `others`               | `hidden`, `strip` (small tiles), `names`                                  | `hidden`         |
| `audio`                | `all`, `onScreen`, `duck` (others quieter, −18 dB), `custom` (per person) | `all`            |
| `includeMe`            | own camera and microphone                                                 | on               |
| `screenAudio`, `names` |                                                                           | on               |
| `noVideo`              | `avatar`, `hide`                                                          | `avatar`         |
| `quality`              | `720p30` 3 Mbit/s, `1080p30` 6 Mbit/s, `1080p60` 9 Mbit/s                 | `1080p30`        |

Layout, sound and quality start from Settings > Recordings.

## Picture

- For each frame, `layoutFrame` in `layout.js` chooses the speakers once per
  scene. The same choice gives the tile rectangles and the sources for the
  `onScreen` mix. Screens and featured people are included in that mix.
  Side tiles and name labels do not add sources.
- A new speaker appears after 1.5 s of speaking, and one is replaced only after
  4 s of silence. Pinned people come first.
- A worker gives the clock, so a hidden tab records at full rate. Tiles move in
  250 ms, or at once with reduced motion.
- While recording, the tab asks others for video in the size of its program, even
  when its own view is hidden.

## Sound

48 kHz stereo, one gain per source, a compressor and a limiter. Changes of gain
are ramped, so there are no clicks. The mix does not change what people hear in
the call.

## Who sees it, who can refuse

- `recording: true` in the call state shows `● <nick> recording` to everyone, and
  the chat gets a note at the start and the stop.
- With `optOut: true` the program shows "opted out" instead of the person's video
  and drops their sound, from the next frame on. The client of the person who
  records does this; a changed client could ignore it.

## Formats

The first one that the browser can encode:

| File | Video | Sound | Typical browser                              |
| ---- | ----- | ----- | -------------------------------------------- |
| MP4  | H.264 | AAC   | Chrome on Windows, macOS and Android, Safari |
| MP4  | H.264 | Opus  | Chrome on Linux; QuickTime does not play it  |
| WebM | VP9   | Opus  | Firefox                                      |
| WebM | VP8   | Opus  | older browsers                               |

Sound has 128 kbit/s, a key frame comes each 2 s where the browser allows it. An
hour takes about 2.7 GB in `1080p30` and 1.4 GB in `720p30`.

## Storage

- Entities `local-recording` (metadata and a reference to the binary) and
  `local-recording-poster`, in the scope of this installation. They are not
  synchronized.
- The recorder gives a chunk each second. The Service Worker notes size and
  duration before a write and confirms them after it, so an interruption loses at
  most the unfinished chunk.
- WebM gets its duration written into the header.
- Below 2 GB of free space the person is warned, below 500 MB the recording does
  not start or stops. The browser is asked once to keep the data.
- The lock `xxii-recording-<id>` shows that a recording is open. At the start of
  the application, open ones without the lock become `interrupted` with the size
  and duration that were stored. They can be played, edited, saved and deleted.
- The poster is the frame at 3 s.

## Playing and saving

- The Service Worker answers `/recordings/<id>/<file>` with support for ranges, so
  the player seeks without loading the file. `?download=1` makes it a download.
- **Save as** writes to a file that the person chooses, where the browser has a
  save picker; otherwise it is a download.
- A recording that is still open cannot be renamed, deleted or saved.
- **Import recordings** copies files into the storage and leaves the originals.
- Group actions use the order shown in the library, even after a refresh.
  Attach and delete each require every selected recording to allow that action.
- A recording can be attached to a chat (up to 10 MB).
- **Publish to chat or feed** asks for a title, a description, chapters and
  captions and puts the recording with these details into the message box
  of the chosen chat.
- **Share video** makes, copies and withdraws links to the watch page. Each
  link has its own token; the node gives the sealed file to whoever holds
  it, and the key stays in the link. Viewers load chunks from each other.
- Deleting a recording names the number of its links first and then
  withdraws them.

## Without a call

**New capture** records the camera, a microphone, a screen and its sound with the
same program: screen only, camera only, or both beside or over each other. It is
not available during a call. Started from a direct conversation, it leaves a
"captured" card there.
