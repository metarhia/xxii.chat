# Call view

What people see and press, in the words of a user, is in the
[README](../../../README.md#calls). This page has the rules behind it.

## Entry

- A chat or direct conversation has a call button. When the chat has a call, it
  becomes "join" with the number of people.
- Cards in the chat show a live call with a join button, the result of an ended
  one (host, duration, people), and a missed one with "call back".
- A direct call rings in each tab: video, audio, decline, a generated tone, and
  a system notification while the page is hidden.
- A link `/?call=<id>&t=<token>` opens the pre-join after the start.

## Pre-join

Opens in the right zone, on a phone as a full-screen sheet: camera preview,
microphone level, devices, `join` and `cancel`. A person without a nickname
enters one. A denied permission does not stop somebody from joining without that
device. In the lobby the person sees that an admin has to let them in; admins get
a notice for each knock, and the list is on top of the People tab.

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
volume, and for admins the host actions.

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
