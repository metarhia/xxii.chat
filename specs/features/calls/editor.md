# Recording editor

Opens a finished or repaired recording. The source never changes; the result is a
new recording. Everything runs in the browser. Code: `recording-editor.js`,
`recording-edit-*.js`, `recording-smart-cut.js`, `recording-remux*.js`,
`recording-timeline.js`.

## Edit

- Times are whole milliseconds of the source. Ranges include the start and
  exclude the end.
- An edit has an outer range and a list of cuts. The cuts are limited to the range,
  sorted and joined where they overlap; what stays between them is the result.
  The single cuts are kept, so each can be changed or removed later.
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

## Guarantees

- The removed picture and sound are not in the new file.
- A copy appears in the library only when its file, size, duration and poster are
  ready. After a cancel, an error or a closed tab no half-made copy stays, and the
  source is untouched.
- The copy plays and seeks after the source is deleted.
- The original does contain what was cut: share the copy, not the original.

The waveform is computed in a worker and kept for the next time.
