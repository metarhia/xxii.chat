# Call media

Code: `media.js`, `mirror.js`, `call-stats.js`.

## Capture

| Source     | Request                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| Camera     | 1280×720 at 30 fps; on a phone 640×480 with a choice of front or back camera                               |
| Microphone | Mono, echo cancellation, noise suppression, automatic gain; `voiceIsolation` with strong noise suppression |
| Screen     | 15 fps with `contentHint: 'detail'`; "Optimize for video" gives 30 fps and `motion`. Audio when available  |

- The browser is asked from the pre-join, an explicit audio or video answer,
  the controls or Settings. Loading the page alone never starts capture.
- The chosen devices are remembered for this installation. A missing device is
  replaced by the default one with a notice.
- Camera off stops the track, so the light goes off. Mute disables the track at
  once and stops it after 30 s.
- A screen can go to the call, or only into the own recording.
- On a phone the camera pauses while the tab is hidden, and a wake lock keeps
  the screen on.

## Mirror

"Mirror camera" is on by default. Frames are flipped once after capture, and
that track is the only one used: self view, links, recording and program. A
screen is never mirrored.

- With `MediaStreamTrackProcessor` a worker flips the frames. Otherwise a canvas
  does it, with a clock from a worker, so that a hidden tab keeps 30 fps.
- A change during a call replaces the track.
- If mirroring cannot start in 5 s, the raw camera is used with a notice. The
  statistics show `processor`, `canvas`, `off` or `failed`.

## Bandwidth

Each sender sets its encoding for each link by the number of participants:

| Participants | Camera               | Screen         |
| ------------ | -------------------- | -------------- |
| 2            | 1.5 Mbit/s, 720p, 30 | 2.5 Mbit/s, 30 |
| 3, 4         | 800 kbit/s, 540p, 30 | 1.5 Mbit/s, 30 |
| 5, 6         | 500 kbit/s, 360p, 24 | 1.2 Mbit/s, 15 |
| 7, 8         | off                  | 1 Mbit/s, 10   |

- A receiver tells the size of its tile. The sender scales the picture down to
  it, and pauses the camera on that link for a hidden tile.
- Loss above 10 % or too little outgoing bandwidth for 5 s lowers the camera one
  row; 20 s without trouble raises it one row. Screen and sound keep their rows.
- Either side can ask for audio only on a link. After a long time of poor quality
  the application suggests it.
- Video codecs in order: VP9, VP8, H.264. Audio: Opus.

## Who speaks

- A participant speaks when the level is above 0.05 for 300 ms, and stops after
  800 ms below it.
- The active speaker is the loudest one who stays so for 1.5 s; it changes at
  most every 2 s.

## Playback

- One element for each remote track. If the browser blocks sound, the view shows
  **enable sound**.
- Volume is set per person from 0 to 200 % and remembered. Above 100 % it needs
  Web Audio. It does not change the recording.
