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

## Guarantees

- The removed picture and sound are not in the new file.
- A copy appears in the library only when its file, size, duration and poster are
  ready. After a cancel, an error or a closed tab no half-made copy stays, and the
  source is untouched.
- The copy plays and seeks after the source is deleted.
- The original does contain what was cut: share the copy, not the original.

The waveform is computed in a worker and kept for the next time.
