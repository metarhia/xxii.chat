# Call view

What people see and press, in the words of a user, is in the
[README](../../../README.md#calls). This page has the rules behind it.

## Entry

- A chat or direct conversation has a call button. When the chat has a call, it
  becomes "join" with the number of people.
- Live cards offer "Join audio" and "Join video". Ended calls show host,
  duration and people. A missed call offers "Call back".
- A direct call rings in each tab: video, audio, decline, a generated tone, and
  a system notification while the page is hidden.
- Choosing audio or video on a ring or live card joins that call in one tap
  if the user has a nickname. Audio leaves the camera off. Both choices
  respect the saved microphone and camera settings.
- The chat header, "Call back", a link `/?call=<id>&t=<token>` or a missing
  nickname opens the pre-join.

## Pre-join

Opens on the right or as a full-screen sheet on a phone. The preview label
marks the camera and microphone level as local until the person presses
`join`. The sheet also has device choices and `cancel`. A person without a
nickname enters one. People can join without a camera or microphone if the
browser denies permission. The lobby confirms the request and lets the
person cancel it. Admins can admit or decline from each notice or the list
at the top of the People tab. Group admins can copy an invitation link from
the call header or the People tab.

## Layouts

| Layout      | Shows                                                                    |
| ----------- | ------------------------------------------------------------------------ |
| `auto`      | A shared screen large with people in a strip, otherwise a grid           |
| `grid`      | Equal tiles                                                              |
| `spotlight` | The active speaker or the pinned tile large, others in a strip           |
| `sidebar`   | The same with a vertical strip                                           |
| `picture`   | The screen with a camera beside it or on top, in a chosen size and shape |

The strip stands at the bottom, top, left or right. Self view and tiles without
video can be hidden. A pin of the person wins over a spotlight by an admin. These
choices change only the own view, not the [program](recording.md).

## Tiles

Video, or initials on a colour of the account. A green bar and a ring show who
speaks. The name chip has the microphone state, "via" and a name for relayed
media, the order number of a raised hand, the connection quality, and
`backstage`. The menu of a tile has pin, full screen, audio only, statistics and
volume, and for admins the host actions. Until the link is up, the name chip
shows "connecting" or "reconnecting". Tapping the connection bars toggles
statistics for that tile. Before the first sample, show the link state and
available ICE state, TURN configuration status and relay policy. Keep
credentials and server addresses out of the overlay.

## Controls

A toolbar with `mic`, `camera`, `share`, `react`, `record`, `more`, `people`,
`chat`, `leave`. Only `mic` and `camera` have a second button, for devices. The
arrow keys, `Home` and `End` move inside the bar, and `Tab` leaves it. The right
zone has the tabs Chat, People, Record and Studio and remembers the last one.

| Keys               | Action                                       |
| ------------------ | -------------------------------------------- |
| `Ctrl+D`, `Ctrl+E` | Microphone, camera                           |
| `Ctrl+Alt+H`       | Raise and lower the hand                     |
| `Ctrl+Alt+S`       | Share the screen and stop                    |
| `Ctrl+Alt+R`       | Start recording; asks before it stops        |
| `Ctrl+Alt+L`       | Next layout                                  |
| `F`                | Full screen, outside text fields             |
| hold `Space`       | Talk while muted, outside text fields        |
| `Ctrl+/`           | List of the keys                             |
| `Esc`              | Closes menus and panels, never leaves a call |

## Hands and reactions

- A hand is part of the call state, ordered by the time it was raised. It lowers
  itself after 3 s of speaking, unless this is off in Settings.
- Reactions 👍 ❤️ 😂 😮 👏 🎉 float for 3 s, at most 3 per second from one person.

## Host actions

| Action                         | Effect                                                          |
| ------------------------------ | --------------------------------------------------------------- |
| Mute, stop camera, stop screen | The client of the person does it and says who asked             |
| Ask to unmute                  | The person gets a question; nothing changes without their click |
| Mute all                       | The same for everyone except admins                             |
| Spotlight                      | Everybody without an own pin sees this person large             |
| Promote, demote                | Co-host; the host cannot be demoted                             |
| Stage, backstage               | [Studio](studio.md#stage-and-backstage)                         |
| Lower a hand, lower all hands  |                                                                 |
| Remove                         | The node removes the endpoint, its links close                  |
| Lock, unlock                   | Nobody new except admins can join                               |
| End for everyone               |                                                                 |

## Small windows

Opening another chat or Settings collapses the call into a mini window with the
active speaker. `more` can move the call into a picture-in-picture window, where
the browser has Document Picture-in-Picture. Back on a phone closes a sheet, then
collapses the call; it never leaves it.

## Notices

Joins and leaves are shown for calls of up to 8 people, and those within 3 s in
one notice. Screen readers hear joins, leaves, raised hands, recording, streaming
and host requests.
