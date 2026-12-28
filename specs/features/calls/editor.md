# Recording editor

Opens a finished or repaired recording. The source never changes; the result is a
new recording. Everything runs in the browser. Code: `recording-editor.js`,
`recording-edit-*.js`, `recording-smart-cut.js`, `recording-remux*.js`,
`recording-timeline.js`.

## Edit

- Times are whole milliseconds of the source. Ranges include the start and
  exclude the end.
- The draft keeps marked ranges in ascending start order. Overlap or a
  shared endpoint merges them into one range. A gap of 1 ms keeps two.
  Undo restores the ranges before a merge. **Save spans** exports one
  recording per resulting range in that order.
- Blue ranges on the waveform correspond to the numbered rows. Selecting
  either keeps the playhead in place. Scroll to the start only if no part
  of the selected range is visible.
- The speed control beside timeline zoom affects preview playback only.
  It starts at 1× and can change during playback, from 0.5× to 2× in 0.25×
  steps. It leaves the draft, output speed and result duration unchanged.
- Preview, waveform and saving use the same list of kept ranges. Example: the range
  2 to 18 s with cuts 6 to 9 s and 12 to 14 s keeps 2–6, 9–12 and 14–18 s, together
  11 s.
- A reversed range, a range outside the recording and an empty result are refused
  with an explanation.
- **Clips** appends other recordings or imported files; each one has its place on
  one timeline.
- **Cut silent pauses** adds cuts for quiet ranges with a little sound left around
  them.

## Picture and output

Crop, rotation, mirror, aspect ratio with fit or fill, resolution, quality, speed
from 0.5× to 2×, and video with sound, silent video or sound only.

## Two ways to save

| Way                           | When                                                                    | Result                                                                        |
| ----------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Lossless copy                 | One MP4, MOV or WebM clip and no change of the picture, speed or output | Complete groups of pictures are copied. The editor asks before it moves a cut |
| Frame-accurate, with encoding | Everything else, or by choice                                           | Exact times. The tab should stay visible                                      |

When smart cutting is available, the editor copies complete groups and
re-encodes only the edges that need it. It chooses cut frames in display
order, even when the decoder receives them in a different order.

## Sound of a cut

| Way of saving                               | Unit of a cut in the sound                          |
| ------------------------------------------- | --------------------------------------------------- |
| Lossless copy and smart cutting             | One sound packet: 60 ms for Opus recorded in Chrome |
| Frame-accurate, with encoding               | One sample                                          |
| Frame-accurate, at a changed speed          | One sample, placed within 15 ms at 0.5×             |
| Frame-accurate, encoded while the clip runs | The moment when the player is heard, about 10 ms    |

One rule holds for all of them, in `recording-sound-cut.js`: sound is kept only if
it lies inside the kept range both by its time in the file and by the time when a
player lets it be heard. These times differ, because browsers play Opus packets one
after another without the gaps between their times, and because an MP4 with
`PreSkip` in its Opus header and no edit list for it, as Chrome records it, is
heard up to 80 ms before its times. Kept sound that fails the rule becomes silence:

- In such an MP4 up to 80 ms at each cut are silent.
- In a file whose sound has holes, about as much kept sound as the holes before a
  cut becomes silence at that cut. The recorder leaves no such holes
  ([sound of a recording](recording.md#sound)); imported files can have them.

### Lossless copy and smart cutting

- Only packets that lie inside a kept range are copied, and silent packets fill the
  rest of the range.
- A decoder remembers sound from before a packet, so an Opus packet is copied only
  from 28 ms after a cut, and in the speech modes of Opus one packet later still.
  With the packets of Chrome what is left of the removed sound is at least 50 dB
  below it. An Opus packet with padding can carry older sound, so it is copied only
  from 1.1 s after a cut. An AAC frame is copied only if the next one is kept too.
- After the silence the Opus decoder needs time: half of the level is back after
  about 80 ms and 95% after 130 to 180 ms.
- Every kept range places its sound anew, so errors do not add up over many cuts.
  Opus sound is within 2 ms of its place, AAC within half a frame, 10.7 ms at 48 kHz.
- A gap of 40 ms or more in the source is filled with silence, so the sound after it
  stays with the picture. A smaller or slowly growing difference is followed without
  silence.
- Sound that an MP4 hides before time 0 is copied only if it is the start of the
  encoder and not longer than that start.
- Copied are Opus with one stream and, in MP4, AAC-LC with 1, 2 or 6 channels. Any
  other sound, sound times that go back and a WebM with several packets in one block
  are refused, because nothing shows where the removed sound ends.
- Chrome can write pictures or sound packets with one time, for example after a pause.
  Such a file can be cut there too, also when several of them end a fragment of an MP4.
- A WebM that ends in the middle, as after a crash, is read up to its last whole block.
  Damage before the last cluster is refused. In the last one a block with a damaged size
  cannot be told from a torn one and ends the file. Up to 4 MiB of zero bytes after the
  last block, as a power loss can leave them, are the end too.
- A copied MP4 with Opus sound sets `PreSkip` to 0, because the edit list of the
  file and the sample times place the sound.

A refused file is encoded in smart cutting if the browser can encode the same
container. The container never changes by itself: otherwise the editor says that the
file cannot be cut without encoding and names the way to choose.

### Frame-accurate, with encoding

- Sound is decoded, cut to the sample and placed by its time in the file. A gap of
  40 ms or more becomes silence, a smaller difference stretches one packet. Long silence
  is encoded in parts of one second, so the page stays usable and a cancel works at once.
- At a changed speed the sound keeps its pitch. It is put together from pieces of 20 ms
  (`recording-tempo.js`), chosen within 7.5 ms so that they fit, and every kept part has
  the exact length of its picture. Only kept sound goes in. A piece can so be 15 ms from
  its place at 0.5×, 10 ms at 0.75× and 6 ms or less from 1.25×. The places are not early
  or late on average: tones are within 6 ms at 0.5× and 4 ms at the other speeds.
- When WebCodecs cannot read or encode the clip, it is played and recorded.
  This takes as long as the result, after 1 to 2 s in which the encoder starts. The sound
  of the copy begins with its first picture, also on a device that is busy then.
  The sound opens and closes by the clock of the player, and closes earlier by the
  difference between the two times above. If the file cannot be read, 80 ms are
  taken. At a changed speed the player mixes sound from a window around its place, so
  the sound closes 30 ms earlier.
- The browser holds back a few milliseconds of sound when the clip and its sound output
  have different sample rates. Between two kept parts the player therefore plays 100 ms
  muted, outside the recording, so that no removed sound opens the next part.
- A kept part stays open until its sound is written, if more than 30 ms of it are
  missing at its end or if the encoder still has more than 80 ms to take. The page was
  then busy, or the sound had a hole there. The usual delay is 8 to 18 ms, and that much
  can be missing at the end of a part. A device that gives its sound in batches of about
  85 ms holds the picture for 0.1 to 0.2 s at each cut. Without any sound the wait ends
  after 0.5 s. If the sound is not written after 30 s, the save fails.
- If the device stops for a moment while the clip runs, the result gets longer by that
  time. The picture stands still and the sound is silent there, and both go on
  together, about 50 ms apart.
- In an MP4 from Chrome the sound stays up to 80 ms ahead of the picture, as it is in
  the player.

## Guarantees

- The removed picture and sound are not in the new file.
- A copy appears in the library only when its file, size, duration and poster are
  ready. After a cancel, an error or a closed tab no half-made copy stays, and the
  source is untouched.
- The copy plays and seeks after the source is deleted.
- The original does contain what was cut: share the copy, not the original.

The waveform is computed in a worker and kept for the next time.
