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

On a device that is too slow the mixer stops for moments and that sound is lost.
`recording-sound-fill.js` stands between the mixer and the recorder and keeps the
sound on the clock of the capture. What counts as a hole is decided in
`steady-sound.js`, for a stream too:

- Sound is written without gaps, and its times are the count of its samples. So the
  time in the file and the time of playing one packet after another do not part.
- The length of the sound follows the clock of the capture within about 40 ms, no
  matter how long the recording is.
- An audio device whose clock is up to 500 ppm fast or slow, or that delivers sound
  in batches of 50 ms, loses no sound and gets no silence. A 10 ms chunk is made one
  sample longer or shorter while the difference is more than 5 ms.
- Only sound that is really missing, 40 ms or more, becomes silence of its length.
  To tell it from sound that only comes late, up to 200 ms wait after a hole.
- Sound that comes after silence was written for it is dropped, and never more than
  that silence. Missing and dropped sound both count for the warning below.
- While the mixer stands still and the page works, silence is written every 5 s, no
  matter how long this lasts, also when the mixer never gave any sound. The seconds
  are counted by a timer of the page, so the time of a freeze is not among them. In a
  hidden tab whose timers run once a minute it is written once a minute.
- After a freeze of the whole page or device the missing time is written as silence at
  20 times its speed, so that little of it waits in memory: 15 s for 5 minutes. Sound
  that comes meanwhile waits for its turn.
- The same holds for a longer hole, for example after several short freezes: it is filled
  whole, so the sound after it stays in its place. One hour takes 3 minutes. Of the
  sound that comes in these minutes only 30 s can wait, and the rest becomes silence.
  So sound is lost only after a hole of more than 10 minutes.
- A freeze of 5 minutes or more ends the recording. The file keeps what the browser had
  given out before the freeze and nothing after it, so up to the last 4 s before the
  freeze can be missing. The person is told why the recording ended, unless the freeze
  came while a stop was being finished. A freeze during a pause changes nothing. Some
  systems stop the clock of the browser while the device sleeps. There a sleep takes no
  time in the recording.
- Up to 30 s of sound wait while the tab is busy, about 12 MB.

Each start and each end of a pause opens the sound anew, so nothing said during a
pause is recorded. A pause and a stop count from the moment of the click: sound
captured before it is written, later sound is not. Then 80 ms of silence bring the last
sound through the encoder, and only then the recorder pauses or stops, usually about
100 ms after the click. The picture goes on until then. This takes longer in some cases:

- A silent device is given up after up to 0.4 s.
- While queued sound is still being written, the recorder waits for it, up to 30 s
  in all. It gives up when nothing was written for 2 s, and drops the rest. After a
  pause this rest becomes silence and counts for the warning below. At a stop the
  sound of the file just ends earlier, and nothing tells the person about it.
- On a device that was behind, the silence and the wait last as long as it took to
  write the sound after the click, up to 2 s, because its encoder is behind too.
  Chrome drops what the encoder has not taken by then, and does not say so.
- While the silence of a freeze is still being written, the recorder waits for the rest
  of it, up to 15 s, and then up to 2 s more for the encoder.
- So one pause or stop takes 35 s at worst. Clicks that follow each other quickly wait
  in turn, so a pause, a resume and a stop can take that twice.
- In a hidden tab the browser runs timers once a second, so 80 ms can become 1 s, 0.4 s
  and 2 s can become 3 s. The sound of that wait is silence.

If this step fails, if the mixer ends its track, or if the browser does not take a
written chunk of sound for 10 s in which the page works, the recording ends and keeps
what it has, after the same wait for the encoder, and the person is told. With timers
that run once a minute this takes up to 3 minutes. The recording ends only if the same
chunk still waits one timer later. A timer that comes late is not counted, so uneven
timers delay this and the silence for missing sound: with steps of 1 s and 3 s in turn
to about 40 s and 20 s.

This step needs `MediaStreamTrackProcessor` and `MediaStreamTrackGenerator` for sound.
Without them the sound of the mixer is recorded as it is. Firefox has neither. Measured
in Firefox 162 on Linux:

- The recorder of Firefox gives the sound even times without holes, and a busy page
  loses no sound.
- While the audio context is suspended, Firefox writes silence of the same length by
  itself.
- When the audio thread is overloaded, the lost sound is missing without a trace in the
  times, and all later sound comes earlier than its picture by that length. Nothing can
  be put in its place without an encoder and a file writer of our own. The warning below
  works, because it compares the clock of the mixer with the clock of the page.

In Safari nothing of this was measured. WebKit offers the two interfaces only for
pictures and only in workers, so there too the sound is recorded as it is.

- When the clock of the mixer falls behind or silence is added, 250 ms or more within
  10 s of recording, the panel says that the device is too slow and some sound is
  lost. The text goes after 10 s of recording without such a loss. Time on pause
  does not count, so the text stays during a pause. The clock of the mixer is read
  50 ms after each tick, because a browser shows an old value right after a busy
  moment. If this reading is late itself, the clock is read once more.
- The time until the mixer gives its first sound is not lost sound. After 2 s without
  any, the check starts anyway.

Leaving the call ends the recording. Its last picture is the last one of the call: the
program stands still from that moment, while the last sound is written. This holds too
when the call is left while the recorder is still opening. Closing or
reloading the tab does not finish the file, it becomes `interrupted` (see below).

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
| WebM | VP9   | Opus  | Chromium without H.264                       |
| WebM | VP8   | Opus  | Firefox                                      |

Sound has 128 kbit/s, a key frame comes each 2 s where the browser allows it. An
hour takes about 2.7 GB in `1080p30` and 1.4 GB in `720p30`.

## Storage

- Entities `local-recording` (metadata and a reference to the binary) and
  `local-recording-poster`, in the scope of this installation. They are not
  synchronized.
- The recorder gives a chunk each second. The Service Worker notes size and
  duration before a write and confirms them after it, so an interruption loses
  only what the browser has not given out yet. In WebM this is about a second. MP4 comes
  in whole fragments, so it can be the last 4 s, and a shorter recording has nothing
  to play. While the mixer stands still the browser holds back the picture until the
  next silence is written, so 5 s more can be lost. An interrupted WebM usually ends
  inside a block; the editor reads it up to the last whole one.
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
