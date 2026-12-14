# Settings

Code: `settings.js`, `settings-*.js`, `app-settings.js`, `call-settings.js`.

## Sections

| Id              | Contents                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------- |
| `profile`       | Nick, photo, conference title, account id, linked devices, recovery code                    |
| `appearance`    | Theme, size of text in messages, density                                                    |
| `notifications` | Permission of the browser, ringtone, calls, direct messages, replies, notices in a call     |
| `media`         | Microphone, speaker, camera with preview, joining, noise, push to talk, languages of speech |
| `network`       | Public STUN, own STUN and TURN servers, force relay                                         |
| `recordings`    | Defaults for recordings                                                                     |
| `streaming`     | Destinations for WHIP                                                                       |
| `storage`       | Use of space, keep data, danger zone                                                        |
| `conflicts`     | Concurrent changes and how to resolve them                                                  |
| `security`      | Password, lock after inactivity and sleep, lock now                                         |
| `shortcuts`     | Keys                                                                                        |
| `about`         | Version and update, installation, connection, diagnostics log                               |

Settings open with the button in the profile row, `Ctrl+,`, the jump dialog, or `/?settings=<id>`. Closing
returns to the chat with its draft. During a call it collapses into the mini window first.

## Fields

| Field                                 | Values                                  | Default              |
| ------------------------------------- | --------------------------------------- | -------------------- |
| `theme`                               | `system`, `dark`, `light`               | `dark`               |
| `textSize`                            | `s`, `m`, `l`, `xl`: 12, 13, 15, 17 px  | `m`                  |
| `density`                             | `comfortable`, `compact`                | `comfortable`        |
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
and speaker, ICE servers and streaming destinations stay on one device.

## Notifications

A system notification for a message appears only while no tab of the application is visible, once for a message
even with several tabs. A click opens the message. Messages that came while the application was closed are not
announced later.

## Storage

The section measures messages, files and recordings in the browser and shows the estimate of free space. Each
action of the danger zone opens a dialog that names what is lost and what stays:

| Action                   | Removes                                                   |
| ------------------------ | --------------------------------------------------------- |
| Clear messages and files | Local copies; nodes and other peers can send them again   |
| Delete recordings        | All recordings in this browser; not while one is running  |
| Reset settings           | Chosen devices and network settings of this browser       |
| Reset on all devices     | Values of the fields above, on all devices of the account |
| Reset device identity    | Keys of this device; it starts an account of its own      |
| Clear all data           | Everything of this installation                           |
