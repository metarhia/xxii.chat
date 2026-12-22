# Settings

Code: `settings.js`, `settings-*.js`, `app-settings.js`, `call-settings.js`.

## Sections

| Id              | Contents                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `profile`       | Nick, photo, conference title, account id, linked devices, recovery code                               |
| `appearance`    | Theme, size of text in messages, density, language. Texts come from the catalogue                      |
| `notifications` | Permission of the browser, ringtone, calls, direct messages, replies, notices in a call                |
| `media`         | Microphone, speaker, camera with preview, joining, noise, push to talk, languages of speech            |
| `network`       | Public STUN, own STUN and TURN servers, force relay                                                    |
| `access`        | Person ID, own request for access and its state; for administrators accounts and decisions             |
| `periods`       | Signed history of the node: newest closed period, kept records, findings; the clock for administrators |
| `recordings`    | Defaults for recordings                                                                                |
| `streaming`     | Destinations for WHIP                                                                                  |
| `storage`       | Use of space, keep data, danger zone                                                                   |
| `conflicts`     | Concurrent changes and how to resolve them                                                             |
| `security`      | Password, lock after inactivity and sleep, lock now                                                    |
| `shortcuts`     | Keys                                                                                                   |
| `about`         | Version and update, installation, connection, diagnostics log                                          |

Settings open with the button in the profile row, `Ctrl+,`, the jump dialog, or `/?settings=<id>`. Closing
returns to the chat with its draft. During a call it collapses into the mini window first.

## Fields

| Field                                 | Values                                  | Default              |
| ------------------------------------- | --------------------------------------- | -------------------- |
| `theme`                               | `system`, `dark`, `light`               | `dark`               |
| `textSize`                            | `s`, `m`, `l`, `xl`: 12, 13, 15, 17 px  | `m`                  |
| `density`                             | `comfortable`, `compact`                | `comfortable`        |
| `language`                            | `system` or a catalogue tag             | `system`             |
| `ring`, `ringVolume`                  | on or off, 0 to 100                     | on, 50               |
| `notifyCalls`, `notifyText`           | on or off                               | on                   |
| `notifyDirect`, `notifyReplies`       | on or off                               | off                  |
| `callToasts`                          | on or off                               | on                   |
| `speechLanguage`, `dictationLanguage` | a language tag                          | language of the page |
| `joinMicOff`, `joinCameraOff`         | on or off                               | off                  |
| `mirror`, `pushToTalk`, `autoLower`   | on or off                               | on                   |
| `noise`                               | `standard`, `strong`                    | `standard`           |
| `title`                               | up to 48 characters                     | empty                |
| `recordingLayout`                     | `speaker`, `speakers`, `grid`, `pinned` | `speakers`           |
| `recordingAudio`                      | `all`, `onScreen`, `duck`, `custom`     | `all`                |
| `recordingQuality`                    | `720p30`, `1080p30`, `1080p60`          | `1080p30`            |

An unknown value becomes the default. These fields belong to the account and reach its other devices. Chosen microphone, camera
and speaker, ICE servers, streaming destinations and the choice about the
browser speech service in closed chats stay on one device.

## Automatic lock

The idle time and the choice to lock after sleep belong to this device.
The tab applies a change immediately. Reading the worker's saved settings
while a write is pending leaves the tab's current lock timer in effect.

## Notifications

A system notification for a message appears only while no tab of the application is visible, once for a message
even with several tabs. A click opens the message. Messages that came while the application was closed are not
announced later. A reply in a followed thread is announced also when the thread was followed long ago: the notice
waits until the worker says whether the thread is followed, and notices keep their order.

## Node history

The section shows the node in use, its newest closed period, the number of
kept records, the time they were last compared and every finding, newest
first. Administrators of the node also see its clock and trusted time with
a button to confirm a held clock, the confirmations, and the last check of
all lists with its problems; this part is read from the node only while the
section is shown. While a finding of the node in use stands, "Trust the
history as it is now" asks for a confirmation and starts a new chain. See
[signed history](../chat/signed-history.md).

## Storage

The section measures messages, files and recordings in the browser and shows the estimate of free space. Each
action of the danger zone opens a dialog that names what is lost and what stays:

| Action                | Removes                                                   |
| --------------------- | --------------------------------------------------------- |
| Delete recordings     | All recordings in this browser; not while one is running  |
| Reset settings        | Chosen devices and network settings of this browser       |
| Reset on all devices  | Values of the fields above, on all devices of the account |
| Reset device identity | Keys of this device; it starts an account of its own      |
| Clear all data        | Everything of this installation                           |

After clearing all data, the chat tabs leave the old worker before any
tab registers a new one. They reopen with the same new device identity.
While another page of the site still uses the old worker, the browser
keeps it: the tab removes it again and starts once that page is closed.

If the worker refuses the reset, the settings stay in place and the
notice says `Could not reset settings`. Only a successful reset shows
`Settings reset`.
