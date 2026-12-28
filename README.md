# XXII Chat Implementation

Local-first chat on Metarhia: [impress](https://github.com/metarhia/impress)
server, [metacom](https://github.com/metarhia/metacom) transport, and
[globalstorage](https://github.com/metarhia/globalstorage) Storage with optional
synchronization. Terminal-like UI follows the
[chat terminal theme](https://www.figma.com/design/eMClRRHH4GKf3G58RhfK8d).

This page describes the features in detail. How it works, how to run it and how
to change it: [docs/](docs/README.md). What it must do, APIs and decisions:
[specs/](specs/README.md).

- Use Node.js 24 or later.
- Run `npm ci` to install the revisions in `package-lock.json`.
- Start server: `node server`
- The `api` group serves the app on `XXII_PORT` (default `8000`):
  [`http://127.0.0.1:8000/`](http://127.0.0.1:8000/). One port, no balancer,
  so call state stays in that thread
- The `rtc` group serves STUN and TURN on `XXII_ICE_PORT` (default `3478`)
  over UDP and TCP. metaice is the provider behind that group, and impress
  owns the sockets
- Server data is kept in `application/data`, set `XXII_DATA` to use another
  folder. The node opens its database under `globalstorage` in that directory.
- `XXII_BIND_HOST` selects the API and STUN/TURN listening interface.
  Behind an HTTP proxy, set `XXII_ICE_BIND_HOST` to the local IP that
  receives STUN, TURN and relay traffic.
  See [deployment](docs/operations/README.md).
  `XXII_API_TLS=1` enables direct TLS for the API, with names supplied by
  `XXII_API_DOMAINS`.
- `XXII_STORAGE_CACHE` controls the size of the lazy record cache.
  The storage journal uses
  `XXII_STORAGE_RECENT_SEGMENTS`, `XXII_STORAGE_SEGMENT_BYTES` and
  `XXII_STORAGE_RECENT_AGE_MS` to set its count, per-segment size and age.
- The Service Worker owns the browser database and Metacom connection. Tabs
  submit commands over local ports. Authoritative data lives in async OPFS
  and IndexedDB holds derived indexes. Use a fresh XXII_DATA directory when
  evaluating this local-first storage format.
- A node keeps the encrypted lists of direct chats of the accounts it
  accepted, so a message reaches a contact who is offline.
- A [contact from another node](specs/features/chat/two-nodes.md) signs
  in as a guest for one conversation. Each node keeps its own list.
  Guests can submit their account's signed entries, check which exact
  texts arrived and mark how far they read. They can open a direct
  device link or ring their contact without access to history, presence
  lists or chat notifications.
- `npm run static` copies browser builds of metacom, globalstorage, and
  metautil into `application/static`

## Features

- Contacts use account IDs. Each installation has its own device ID and
  keys. Presence is grouped by account, and direct conversations synchronize
  between authorized devices.
- Linked devices can open your profile photo and synced recordings from
  the node even while the original device is offline.
- The node catalogue lists open chats and feeds chosen by an administrator.
  Click a name to read the chat or feed, or **Follow** to keep it in the
  sidebar on all your devices. Open chats keep receiving messages when
  you link another device.
- You can leave a chat open while waiting for an administrator to accept
  your account. When access starts, the chat catches up and receives new
  messages without a reload.
- When you open older messages or pins, the device checks the path back
  from the latest entry without downloading every message along the path.
  **Check this message** works even if the node changed its signing key
  while you were away. **Node history** warns if the node omits a key
  version your device has already verified.
- If an administrator restores the node from a backup, check with them
  before choosing **Trust the history as it is now** in **Node history**.
  This device checks its chats and personal list against the restored node
  and sends its own missing entries again with their original signatures.
  Messages from other people may disappear until their devices resend them.
- Feeds: `#feed` timelines of posts, the first line of a post is its title
  (`Ctrl+Enter` publishes), cards show author, date, excerpt, replies, and
  reactions, a card opens the full post in place with an outline from
  `#`, `##`, `###` headings and its replies under it. Feed owners and admins
  can choose **Delete** on a card or in the open post. The card marks the
  post as deleted and still opens its comments
- Pin contacts, feeds, and chats from their row menu to keep them at the top
  of their section. Pins are personal and shared across tabs in this browser.
  Each section shows up to ten items until you choose to show more
- The sidebar's Collections section opens Saved Messages, Followed threads,
  Playlists, Watch Later, and Continue Watching directly
- Hide a chat or feed from its row menu or the open chat's `⋯` menu.
  This browser hides its row, unread counts and notifications. Choose
  **Undo** within five seconds or find it with `Ctrl+K` and open it again
- **Remove contact** keeps the history. Your earlier links stop working
  for that person. Invite them again or open a valid link they sent you,
  even before you removed them. If they moved, use a link from their new
  server. Choose **Send request** and have the person who made the link
  **Accept** in the same chat. Unblock before removing or restoring a contact
- If someone cancels just as you accept, your chat can show that the
  other server hasn't confirmed your acceptance. Either of you can make
  a new invitation. Open the new link and accept the request as usual
- Channel names may start with an emoji icon (`📣 news`). Owners and admins
  can click the description in the top bar and press `Enter` to save. The
  editor opens locally. A save can replace a change made while it was open.
- Groups: **New group** in the sidebar asks for a name, an optional
  description and picture, and the mode, which never changes. An ordinary
  group is read by its members and the server, a closed one only by its
  members, and newcomers do not see its earlier messages. The members panel
  of every chat starts with who can read it; in a group it lists the
  members with their roles and offers what the own role allows: adding a
  contact or a person by id, changing roles, removing, leaving. Every
  invitation, including one from a contact, waits as a request with
  **Accept** and **Leave**, silent and without unread counts. Accepting opens
  the group's available history immediately. Leaving a request removes it
  from this device once the node confirms the change. If you leave a group
  you already joined, you keep its history until you delete it
- Replies stay in the chat in time order. A thread contains a root message
  and all its replies. Each thread uses one of 32 colors for author nicks
  and the stripe at the left of each row. The root shows a right-pointing
  reply arrow and the reply count.
- Start a reply with the hover reply button, `R` on the selected message,
  a double click or tap, or a swipe to the right on touch screens. Start
  the swipe at least 24 px from the left edge. Drag to select text.
- `Quote` in the message menu quotes the start of the message
  or the text you selected in that message, up to 300 characters. Right-click
  selected message text to open the menu. Reply gestures also quote text
  selected in the message. The quote appears on
  every peer. Click a quote to jump to its message. For distant jumps,
  `↓ back` returns to the reply.
- Click or tap any thread message, its root's reply counter, or a quote to
  select the thread. All its rows take one shade of the thread color and
  the chosen message a stronger one, so stepping changes only two rows.
  Other threads and standalone messages dim, and their stripes darken.
  The bar above the messages shows the chosen message's position and buttons
  to step through the thread. Select another thread to switch. Click the chosen
  message again or click outside the thread to clear. The selection bar's `✕`,
  `Esc`, and the phone's back button also clear it. Clearing restores the saved
  scroll position after a jump or step. If the root is above the loaded
  messages, selection loads up to 10 older pages.
- The composer replies to the latest message of the selected thread by
  default. Click a member of the selected thread to reply to it. Thread
  selection keeps the composer clear of quote previews. Use `Quote` to
  include quoted text and the thread bar's `✕` to leave the thread.
- Every full device downloads and checks the entire history of each direct
  chat in the background, including chats you have never opened. Search
  covers the messages already here, even offline. Storage devices keep
  encrypted copies. File downloads follow your file settings. **Storage**
  shows how many chats are complete. If space runs low, free space and
  choose **Retry** there.
- Direct messages and call and recording cards appear in the order of
  their signed times. A late message can appear higher up. Waiting messages
  keep their place when confirmed. Read marks follow your node’s positions.
- Chats support pins, clickable links and search on this device. Opening
  a chat or jumping to a message loads a page of 100 entries. The tab
  keeps up to 500 entries. The newest page keeps updating while missing
  messages load. Consecutive messages of one author are grouped and days
  have sticky labels
- The search bar closes itself and clears its filter when focus leaves it
  (except into the found messages), on `Esc`, when the chat changes, and when
  a panel, settings, recordings, a menu, or a call opens. A click on a found
  message closes the search and keeps that message in view and selected. The
  `Search` button is highlighted while the search is open. In a call the
  Chat tab has a search icon next to the `×` (and `Ctrl+F` switches to Chat
  and opens the search); changing tab or collapsing the call closes it
- A message row shows the nick on the left and the time on the right. On
  hover the time gives way to a toolbar: reply, share, forward, edit and
  delete for your own messages, select, and `⋯` for the menu
- The menu opens with right click or `⋯` and has reactions and icons for
  Reply, Quote, Thread, the toolbar actions, Pin, Copy text, and downloads.
  The arrow keys walk the rows of reactions like a
  grid. On touch screens a long press lifts the message with
  reactions above and actions below, and a swipe to the right replies, a
  double tap replies too
- Every menu of the app is one component with menu roles. `↓`/`↑` move
  through the items and wrap around, `Home` and `End` jump, `Enter` and
  `Space` choose, a letter jumps to the next item that starts with it, and
  `←`/`→` move inside a row of choices. Disabled items are skipped and say
  why in a muted line. `Esc` closes the menu and returns focus to its
  button, `Tab` closes it and moves on, and only one menu is open at a time.
  Closing a pointer menu with no item focused restores the previous focus.
  A menu next to a button opens above or below it, whichever has room,
  and closes on a click outside, a scroll of the list behind it, or a
  resize. On a phone every menu is a bottom sheet over a dimmed screen: a
  swipe down or the back button closes it
- Share puts `/?chat=<id>&message=<id>` on the clipboard. Opening it switches
  to the chat and scrolls to the message once it is loaded
- Forward picks a chat or contact in the jump dialog and posts a copy with
  its text and files there, marked `from <nick>`; a click on the mark opens
  the original
- Edit opens an editor in the message row. `Save` or `Enter` saves, and
  `Cancel` or `Esc` closes the editor. `Shift`+`Enter` inserts a line break.
  The main composer keeps its draft, and the message shows `edited` after
  saving. Delete asks first and cancels an unsent message or post. If
  sending has already started, the worker queues a deletion even while
  the tab is waiting for confirmation. It waits seven seconds before
  sending the deletion so you can undo it. A deleted message
  without replies disappears, one with replies stays as `message deleted`
  so its thread keeps its shape and color
- Select starts picking messages: a click toggles one, `Shift`+click adds a
  range, and the bar copies them as `nick: text` lines, forwards them, or
  deletes them when all are yours; `Esc` or `✕` ends it
- Reactions toggle: clicking your reaction again removes it, your reactions
  are highlighted, and a reaction shows who reacted on hover. Messages show
  their active reactions. Open the message menu to choose one of the 18
  reactions.
- Markdown: messages and posts render headings, emphasis, lists, task
  lists, quotes, tables, links, and fenced code with syntax highlighting.
  The composer, the editor, and `Copy text` keep the raw text, and images
  never load
- Write `- [ ] Option` in a message or feed article to add a vote choice.
  Readers can select or clear multiple choices, with one vote per peer per
  choice. The app calculates the totals from votes. Editing the surrounding
  text or changing the order keeps the totals with their original choices.
  Renamed or removed choices with votes appear under **Votes for previous
  options**. Checked tasks, quoted text and code keep their normal display.
- Call records in the chat are compact cards: the host nick, duration, and
  people, or a live call with audio and video join buttons
- Replies to me: `↩ N` next to the unread count in the chat header and the
  chat list counts unread replies to your messages. Click it to select the
  thread of the next unread reply and jump to it
- Unread: per chat read position kept by the node for the account, badges
  (with `@` when you are mentioned), a `new messages` line, a jump-to-latest
  button with the count, unread total in the tab title and on the installed
  app icon. Opening the dashboard, settings, recordings or a collection
  leaves messages in the chat underneath unread
- Attach, drop, or paste files of up to 256 GiB into messages and posts.
  The node stores identical bytes once and checks access for each use.
  After a node restart, the same device can resume an interrupted upload
  from the parts the node still holds. The percentage counts file bytes.
  Downloads use a local copy, the selected node, or an authorized peer.
  Images show previews sized before loading and open in a viewer with
  arrows and swipe.
- **Shared media** in the chat header lists media, files and links
  from that conversation. Use **Bookmark** in a message's menu, or open
  **Collections > Saved Messages** to write a private note. Bookmarks and
  notes are kept in this browser.
- Dictation, transcription and reading aloud use speech on the device when
  available. In closed groups and direct chats, the browser's speech service
  needs your permission. Change your choice in **Settings > Media**.
- Use the microphone or circle in the composer to record a voice or video
  message up to 60 seconds. Press the same button to cancel while waiting
  for permission, or to stop and attach a recording in progress. Use **×**
  to remove it before sending. Voice messages play inline with a waveform
  and playback speed. Regular and circular videos show Play/Pause, a seek
  bar, Stop and a full-screen button along the bottom edge
  of the player. Rectangular videos show file size, elapsed time and duration
  in the upper-left corner. These details fade with the controls over three
  seconds. Move the pointer over the video or use the keyboard to bring them
  back. Open **Video actions** (⋯) in the upper-right corner for playback,
  mute, download, save to Recordings and transcript options.
- Use **Follow thread** in a message's menu to track replies in
  **Collections > Followed threads**. Type a contact's nickname with `@`
  or choose the contact from the **@** button in the composer. The reply
  notification setting also covers followed threads and mentions.
- In **Invite contact**, choose **Create invitation** to share a link
  or QR code with someone on another node. It works once for seven days.
  **Withdraw** cancels an unused invitation. For someone on this node,
  **Copy link** still gives the short profile link
- To use an invitation on your own node, paste the link in **Invite
  contact**, scan the code or open its image. Check the contact and node
  before choosing **Send request**. The other person can **Accept** or
  **Decline**. You can **Cancel** while waiting. If you both send a request
  to each other, the chat opens automatically
- If a contact's server key changes, the chat shows a warning and keeps
  your messages queued. Check with your contact before using a new invitation
- Blocking pauses a conversation immediately. Offline changes reach your
  node when you reconnect. Unblocking resumes waiting messages
- Composer grows with the text, keeps a draft per chat, typing anywhere
  focuses it
- Direct messages, edits, reactions and votes go immediately to
  linked devices of the contact and your other linked devices. The message
  shows **delivered directly** when the contact's device confirms it.
  You can open files received directly before your node confirms the message.
  Choose **Download** in the file menu to save it under its original name
- For a contact on another node, your device sends the same signed,
  encrypted entry to both nodes. While only one server has the message or
  file, the note names the server that has it. Your full devices retry
  automatically. **Copy failed** means a permanent refusal. Each node
  tracks the last message you saw by its own position in the chat
- Between nodes, **Undo** lasts five seconds. The device waits at least
  seven seconds before sending a deletion. Once sent, it is final
- Existing authenticated WebRTC links can exchange their permitted content
  during a node outage. The service worker caches the app and commits offline
  work to its OPFS database. Pending updates reconcile when an eligible peer
  or the selected node becomes available.
- The version button below Settings checks for updates or restarts into an
  available release. Settings > About also shows the version and update
  status. See [Releases](#releases)
- Tabs share one selected-node WebSocket through `MetacomProxy`. A tab that
  holds the Web Lock runs WebRTC links for the installation.
- Keyboard: `Ctrl+K` jumps to a chat, feed, contact, or command (Settings,
  Keyboard shortcuts, Recordings, New capture), `Ctrl+,` opens settings, `Alt+↑`/`Alt+↓`
  previous or next chat, `Ctrl+F` search, `Ctrl+P` pinned; `↑` in an empty
  composer selects the last message, `↑`/`↓` move, `Enter` or `Shift+F10`
  opens the menu, `R` replies, `E` edits your own message, and `F`
  selects the thread of the current message. Use `[`/`]`, `↑`/`↓`, or
  `←`/`→` to step through the selected thread.
  `Esc` closes the top overlay, clears a reply target or thread selection,
  closes an open post, or toggles the sidebar
- Mobile: the back button closes the sidebar, panel, viewer, menu, thread
  selection, or post. The layout respects safe areas and the on-screen
  keyboard and offers bigger touch targets
- Nick shared between tabs, members list, and activity log
- In the sidebar, use ↑ or ↓ to select another row and Enter to open it.
  The current view and the selected row have distinct backgrounds.
- The profile row at the bottom of the sidebar shows the avatar, nick, and
  connection status. The Recordings button turns red during a recording.
  In Settings > Profile, hover over the avatar to choose or remove a photo.
  On touchscreens the controls stay visible. Your next message in each chat
  shares your saved photo or tells the other people you removed it.
  The version appears below the Settings gear. Hover over the connection
  status for the mesh role and peer count. In an installed desktop window,
  the title bar shows the logo and xxii.chat name. In fullscreen, both
  appear in the sidebar.
- At most three zones on screen: the sidebar, the center, and one right
  panel (pins, members, capture, or the call tabs) that replaces the open
  one. The pins, members, and capture panels close with `×` at the right of
  their header. The profile row, the composer, the right panel's bar, and
  the call controls are bottom bars of one height with their own slightly
  different backgrounds; the composer still grows upward
- Settings (`?settings=<section>` opens a section, `Esc`, `×`, or `‹` in
  the sidebar returns to the chat with its draft): while settings are open
  the sidebar shows the section list under `‹ Settings` instead of contacts,
  feeds, chats, and collections (a hidden sidebar shows for that time), and the
  center shows the section. Sections: Profile (nickname, conference title,
  Person ID), Appearance, Notifications, Audio & video, Network, Recordings
  defaults, Streaming destinations, Storage, Security, Keyboard shortcuts,
  and About (version, update, install, connection, diagnostics log).
  Opening a chat with `Ctrl+K` closes settings. On a phone the list is the
  sidebar sheet and comes first, and Back closes the section, then the screen
- In **Settings > Security**, protect this device with a password and
  choose when to lock it. The idle time defaults to 15 minutes. A new
  choice takes effect in the current tab as soon as you select it.
- **Clear all data** in **Settings > Storage** erases this installation.
  Open chat tabs restart together with a new device identity.
- Appearance (Settings > Appearance, saved in `xxii:settings`): theme
  `system`, `dark` (default), or `light`, message text size S, M, L, or XL
  (12, 13, 15, 17 px for messages, posts, articles, Markdown, and the
  composer), and compact density for message rows and sidebar items. A
  sample message shows the size. Changes apply at once and in every open tab;
  `system` follows the device theme live; `theme.js` sets the attributes
  before the first paint. Browser zoom still scales the whole interface.
  The light theme keeps text at 7:1 contrast or better and separates the
  sidebar, panels, bars, and controls by background alone
- Notifications (Settings > Notifications, saved in `xxii:settings`): the
  browser permission with an `allow` button (a blocked site shows how to
  unblock it), the ringtone on or off with a volume from 0 to 100 and `test`, the system notification for calls while the tab
  is hidden, notifications for new direct messages and replies to your
  messages (off by default) with or without the message text, and the join
  and leave toasts of calls. Rows that need the permission say so and ask
  for it when turned on. A message notification appears only while no
  xxii.chat tab is visible, only for messages that arrive while the app is
  open, once per message even with several tabs; a click focuses a tab and
  opens the message
- Settings > Storage measures this site's local files in OPFS and shows the
  browser's estimate of available space. A switch asks the browser to keep
  this site's data when space is low. Each action in the danger zone asks
  for confirmation. The `clear` action empties local messages and files
  (they come back from the server and online peers).
  The `delete` action removes every recording from browser storage
  when no recording is running. Exported copies stay. **Reset settings**
  restores this browser's defaults. **Reset settings on all devices** also
  resets shared preferences and participant volumes. Both keep your nick,
  Person ID, drafts, sidebar pins, and streaming destinations. If the worker
  refuses, you keep your settings and see `Could not reset settings`
- Recordings screen in the main area (profile row button, the `Recordings`
  command, the call's `more` menu, or Settings > Recordings): a grid of cards
  with poster, title, one line with the chat, date, and size, icon actions,
  a full-width player, and `new capture`. `Esc` or Back closes it. In Settings > Audio & video the
  microphone shows a live level meter and the camera a small mirrored preview
  while the section is open outside a call; without permission the lists ask
  you to allow camera and microphone

## Calls

Settings > Network stores network settings in the browser: public
STUN off by default, user STUN and TURN servers, and force relay.
If two participants cannot connect, a third can forward their mic and video
while the direct link retries. The tiles show who is relaying.
Devices that cannot set playback volume to zero decline relay requests
silently. If autoplay is blocked, **enable sound** lets the device try again.
The chat topbar starts a call. A direct call rings in every tab of the
other person: video, audio, and decline, a generated tone, and a system
notification while the page is hidden. Decline or a miss leaves a
missed-call card with call back. Notification permission is requested once
when starting, joining, or accepting a call, while permission is undecided.
The prompt does not hold up the call. A notification click focuses the tab
that rang, a recent app window, or opens the app; answer in the call toast.

For contacts on different nodes, the caller signs in to the other person's
node for that conversation. Each device uses its own network settings.
If both people call at once they join the same call, without a missed
call for the other ring. Losing the signaling connection, blocking or
removing the contact ends the call. These calls have no invitation link,
lobby, handoff or relay through a third person.

Answer a ring with **Audio** or **Video**. On a live call card, tap
**Join audio** or **Join video**. One tap joins or sends an admission
request. Audio keeps the camera off. Both choices respect your settings for
starting with the microphone or camera off. If admission is required, you can
cancel the request while you wait. An admin can admit you from the notice.
Group admins can use **Copy link** in the call header to invite others.

The chat header, **Call back** and invitation links open a preview. It also
opens if you need to enter a nickname. Check the camera, mic level and
devices, then press **Join** or **Cancel**. The preview and waiting screen
use the right zone. The chat stays in the center with its composer.
An open pins, members, or capture panel makes room and comes back on `cancel`
or `Esc`. Joining switches to the call layout. On a phone the pre-join is a
full-screen sheet.

The share control sends a screen or window and its available audio to everyone
in the call, including later arrivals; while sharing it reads `stop`, and a
`● sharing screen` pill in the call topbar has a menu with `Optimize for video`
(detail or 30 fps video mode) and `Stop sharing`. The Record panel has `Add a
screen to my recording`, which captures without sharing and keeps the source
local. Stopping capture in the browser or leaving the call releases the source.

Call senders budget bandwidth per participant count and receiver tile size.
Hidden tiles pause their camera encoding on that link and resume when shown.
Each remote tile menu has an audio-only control for both camera directions, with
a suggestion after sustained poor quality. Five poor seconds lower camera
quality one row; twenty clean seconds restore one row. Screen sharing keeps
its own budget. Browsers without the required controls show a notice.

The `more` menu of the call offers Auto, Grid, Spotlight, Sidebar and Picture layouts,
self and camera visibility options, stats, and strip placement (for Spotlight
and Sidebar). Double-click a tile to pin or unpin it. Auto features a shared screen; Spotlight follows the active
speaker. Speaking tiles show a green bar and an avatar ring that follows the
microphone level. The mini call follows the active speaker. Press `F` outside
text fields for full screen, or `Ctrl+Alt+L` to cycle layouts.

Open the camera caret to arrange small cameras beside or on top of the
main picture. Choose S, M, L, or XL, a shape (16:9, 1:1, 9:16, or Circle), and
the horizontal and vertical position. Choosing an option switches the call
to Picture layout. During solo capture, the same menu arranges the camera
with the shared screen. In Beside mode, the camera and a shared window or
screen use the full video frame. As the share or call view changes size, the
whole share stays visible and the camera expands into the available space at
its chosen shape. The recording keeps its selected resolution. For a call
recording, use the camera fields in **Recording options** or in the active
Studio scene.

The call controls are a toolbar at the bottom of the call: an icon over a short
label for mic, camera (each with a caret for its device menu), share, react,
record, more, people, chat, and a red leave at the end. `←`/`→`, `Home` and
`End` move between them and `Tab` enters and leaves the bar; `↑` on mic or
camera opens its menu. Muted mic and camera show a red slashed icon. People
and chat are toggles with counts (`People, 1 waiting` for a knock, unread
messages on chat) that open the right zone on that tab, or close it when the
tab is already shown. The right zone has the tabs Chat, People, Record, and
Studio (when available) with badges (unread, people count and waiting, a red
dot while you record, `live`), remembers the last tab, and holds the tab's
tools in its bottom bar (the composer on Chat, `copy link` and `opt out of
recordings` on People, `start recording` and `pause` on Record, `go live` on
Studio). On a phone the tabs are the header of a bottom sheet. As an admin, `leave` asks whether to leave or end the call for everyone.
`Record` asks `Stop the recording?` before it stops, from the control, the
Record panel, and `Ctrl+Alt+R`.
The reactions menu has the reactions and `Raise hand`. Raised hands are
call state: the People panel lists them first, ordered by raise time, and
tiles show the order number. Anyone lowers their own hand from the `Lower hand`
badge on their tile; admins lower any
hand from the tile menu or the People panel, or all hands at once. A hand
also lowers itself after three seconds of speaking unless auto-lower is off
in Settings > Audio & video. The reactions 👍 ❤️ 😂 😮 👏 🎉 float up from the sender's tile for three
seconds. They travel as `reaction` messages on the call data channel, at most
three per second per sender.

Shortcuts in a call: `Ctrl+D` mutes and unmutes, `Ctrl+E` turns the camera
on and off, `Ctrl+Alt+H` raises and lowers the hand, `Ctrl+Alt+S` starts and
stops screen sharing, `Ctrl+Alt+R` starts recording and asks before it stops,
`Ctrl+Alt+L` cycles layouts, `F` toggles full screen, `Ctrl+/` lists the call
keys in a dialog (with a link to Settings > Keyboard shortcuts), and `Esc`
closes open menus without leaving the call. The combinations with
`Ctrl` also work in the composer; `F` and `Space` do not fire in text fields.
Hold `Space` outside text fields while muted to talk: the microphone opens
while the key is down and closes on release, when the window loses focus, or
when the tab is hidden. The `more` menu has groups: View (layout and strip
rows, hide self view, hide tiles without video, stats overlay, full screen,
picture-in-picture), Recording and studio (the Record panel, the recordings
library, Studio, Stop live), and Call (copy the call link as an admin, the
keyboard shortcuts, Settings). Picture-in-picture, in browsers with Document
Picture-in-Picture, moves the call into a small window with the active speaker
and icon buttons for back, mic, camera, reactions, and leave; the reactions
menu opens inside that window, and closing it returns to the mini call;
elsewhere the menu says that it is not available. The mini call has icon
buttons for mic, camera, leave, and expand. Every control is operated with
`Enter` or `Space`.

The sidebar’s settings button and the call’s more menu open Settings;
opening it from a call collapses the call to the mini window.
This browser remembers device choices, join defaults, camera mirroring,
noise suppression, push-to-talk, auto-lower, and network settings. The mic
caret offers microphone and speaker pickers, a speaker test, strong noise
suppression, and push-to-talk; the camera caret offers the camera picker,
mirroring, and on a phone switching cameras. Recording defaults include
layout, audio mode, and quality. A speaker test plays a short tone on the
selected output.

Mirror camera is on by default, in the camera menu and Settings > Audio & video. The
camera is flipped once at capture, so the self view, the preview, the mini
call, and what other people receive all show the same picture; with it off
nothing is mirrored. Toggling it in a call swaps the camera track without
renegotiation. Screen shares are never mirrored. If the browser cannot
mirror, the raw camera is used with a notice, and the stats overlay on your
own tile shows the mirror path.

Recording is local: the record control starts a recording of the call in
this browser, nothing is uploaded. The recorder composes its own picture, the
program, from the call (active speakers, a grid, or chosen people, with the
shared screen, an others panel, name chips, and an avatar or nothing for
people without video) and mixes its own sound (everyone, only people on
screen, others quieter, or a volume per person). The record panel, opened from
`more` or from the recording indicator in the call topbar, shows the time and
size at its top and has these options with a live preview of the program,
and every change applies on the next frame; quality (720p30, 1080p30,
1080p60) is fixed while recording. The panel starts from the layout, audio,
and quality defaults of Settings > Recordings. The browser picks the first format it
can encode: MP4 with H.264 and AAC, MP4 with H.264 and Opus (Chrome on Linux),
WebM with VP9 and Opus, then VP8. The recorder sends one-second chunks to the
browser worker's native binary store in OPFS. The recording, poster, and
metadata share that store with other local files. The worker flushes about
every 5 seconds and checkpoints metadata about every 10 seconds. Reopening
can recover the committed prefix after an interruption. WebM gets its duration
written into the header. Pause leaves no gap in the file. The recorder asks the
browser for persistent storage once,
warns below 2 GB of free space, and stops below 500 MB. While recording the
topbar shows `● nick recording` to everyone in the call, the recorder's own
indicator reads `● 12:31 · 84 MB` (`● paused 12:31 · 84 MB`) and opens the
Record tab, which shows the same time and size at its top, the record control reads `stop` on red (`paused` while paused) without
time or size, and the chat gets a `● nick recorded 12
min` note. The recorder keeps rendering when its tab is hidden: it asks other
people for video sized to their tiles of the program, so they keep sending
even though the hidden call view asks for nothing. Leaving the call asks
whether to stop the recording. Anyone in the call can opt out of other people's
recordings from the recording notice or the People panel. The recording then
shows `opted out` instead of their video and drops
their voice within a frame, and the roster marks them. The recorder's app
honors this; a modified app could ignore it.

Open **Studio** from the call's **more** menu to preview the program and see
who is on stage or backstage. A host can move people from the Studio lists,
a tile's menu, or a People row menu. Backstage participants stay visible and
audible in the call, and their camera, screen, mic, and screen audio are
excluded from the program. They see a backstage chip and a notice when they
move. Hosts can turn on **New people go backstage** for the call, so guests
start backstage when they join or are admitted. Hosts and co-hosts start on
stage. Studio and Record share one program preview and open one at a time.

Turn on **Enable Studio** to switch between **Starting soon**, **Live**,
**Be right back**, and **Ending**. Edit or add scenes with their own layout,
background color or image, title, and music. Scene changes use a cut or a
300 ms fade and appear in the recording. A countdown stays on screen at zero.
Studio settings and assets are saved in browser storage. Branding controls
set the colors, font, name chips, and logo. Music loops in the program and
fades when the track changes. Record still controls recording quality and
storage target while Studio is enabled.

Choose which overlays each scene shows. Save banners and a scrolling ticker
in Studio, and show one banner and one participant lower third at a time.
Participants can set **Title for lower thirds** in Settings > Profile. In the
active call chat, use **Show on screen** from a text message's menu to put
that message and its author's nick on the program. Studio plays one local
video clip at a time, full frame or as a share tile. Clip sound goes to the
recording mix.

Studio can also send the program live over WHIP (RFC 9725) to a media server
such as MediaMTX or a service with a WHIP ingest. In the Studio panel, add
**Destinations** with a name, the WHIP address (`https:`, or `http:` for
`localhost` and other loopback addresses), a token, and a bitrate of 1 to 20
Mbps, and enable up to two.
They are saved in this browser (`xxii:destinations`), and the token is never
sent to the call. **Go live** works with Studio on or off and uses the same
program as recording, so both can run together. Each destination shows
`connecting`, then `LIVE · 5.8 Mbps` with a warning when bandwidth, CPU, or
packet loss limits the stream, or `retrying in 5 s (attempt 2 of 5)`. A server
error, timeout, or lost connection is retried after 2, 5, and 10 s and stops
after 5 failed attempts in a row; a rejected token stops at once. **Stop live**
is in the Studio panel and the call's **more** menu. Everyone in the call sees
`● LIVE` in the topbar and gets an announcement, and anyone can opt out of the
program as with recording. Leaving the call or closing the page ends the
stream and deletes it on the media server (closing the page deletes only
streams sent directly). The browser posts to the media server itself; when
the server has no CORS for this app, the signaling goes through the app's
server relay instead, `stream/whip`, which only members of the call may use
(30 requests a minute), and the media still flows straight to the media server.

Open **Recordings** from the profile row or the call's `more` menu (the
call shrinks to its mini tile) to see local recordings and browser storage
usage. Play and seek in the library
using the service worker's `/recordings/<id>/<file>` route with `Range` support.
A `● nick recorded 12 min` note in the chat shows `▶ watch` when this
browser's library holds that recording, and a call card shows `▶ 1 recording`
or `▶ 2 recordings` for the recordings of that call kept here. `▶ watch`
opens Recordings and plays the recording; the call link plays a single one or
marks the call's cards with a bar on the left. Other people's recordings
stay in their browsers and have no link, and a deleted recording loses its
link.
A card shows the chat name as its title until you rename the recording, and
then the chat moves to the line below. That line reads the chat (only when
renamed), the date (`today 02:05 PM`, `yesterday 02:05 PM`, `Nov 20`, or
`Nov 20, 2025` in English; it follows the interface language), and the
size. The duration sits on the poster at the bottom right, and a recording
that is open or ended unexpectedly shows a badge at the top left. Click the
poster, press `Enter` on it, or use the play button to play. Icon buttons play,
edit, download, and delete. The `⋯` button, a right click, or a long press on
a card opens the actions menu. Rename edits the title in place. In browsers
with a save-file picker, **Save as** copies to a file you choose and shows
progress. **Download** also copies the recording out of browser storage.

Open the **Edit** icon beside **Play** for the full-screen editor. Drag on
the waveform or use **New cut** at the playhead to mark a blue range.
**Save spans** saves the marked ranges as separate videos in time order.
**Play** and **Save** skip them. A range at either edge trims the recording.

Select a range on the waveform or in **Trim & cut** to edit its handles
or times. The playhead stays in place. The waveform scrolls to the start
only when the whole range is out of view. Times accept milliseconds and
apply when you leave the field. Ranges stay sorted by start time. Touching
or overlapping ranges merge. Use **Undo** to separate them again or **×**
to remove a range.

Drag the ruler to seek. Use **+**, **−** and **Fit timeline** to change
zoom. **Preview speed** beside the zoom controls changes playback from
0.5× to 2× without affecting the saved video. Use **Clips** to append
recordings or import video files into browser storage, then change their order.
**Cut silent pauses** marks
quiet ranges for removal with a little sound padding and supports undo.

Use **Picture** to crop, rotate, mirror, or fit or fill a new aspect ratio
(including square, 1:2 and 9:16). The **Output** tab has a speed slider from
0.5× to 2× in 0.05× steps, plus resolution, quality, and file size controls.
Choose video with sound, silent video, or
audio only. A cut on one MP4, MOV, or WebM clip defaults to lossless copying
when the output settings are unchanged. The editor keeps complete groups of
pictures and asks before saving if a cut has to move to a keyframe.
For exact cut times, select **Frame-accurate · re-encode** in **Output**.
**Save** creates a separate file in the browser library. **Download** saves
the result to a file. Keep the tab visible during frame-accurate encoding.

The editor decodes MP4/AAC and WebM/Opus audio in a worker and draws the
waveform as analysis progresses. Silent cuts reuse the waveform analysis.
Recordings stored in the browser library also reuse it across editor sessions.
Short clips can also use the browser’s Web Audio decoder.

Use **Import recordings** to copy existing recordings and videos into browser
storage. To bring back a recording from an older external folder or disk link,
select the original file or its parts. Add multiple parts to one timeline from
**Clips**. A single import opens a paused preview. Press Play to watch it.
Importing leaves the original files in place. A card's menu shows
**Properties** for the format, dimensions, duration, size, bitrate, and audio
track. **Attach to chat** adds the file to the current chat's composer for
review and sending. A video in a
chat can be downloaded or saved to the browser library with **save video**.

Choose **Share video** from a recording's menu, then **Make a new link**.
Leave the dialog open while the recording uploads. **Copy link** gives
the full address. Open **Share video** on any linked full device to copy
the same link again or withdraw it. Each new link has its own token.
An account can have up to 512 links.

On a public node anyone with the link can watch and keep a copy without
an account, even when all your devices are offline. A private node
requires an accepted account. The player checks each chunk it gets from
the node or another viewer. Withdrawal stops new visits once the node
receives it. Anyone who already saved a copy keeps it.

Choose **Keep a copy** and leave the tab open until it says **copy saved**.
Reopen the same link in this browser to watch offline. Keep the link safe.
It contains the key for a sealed video. If saving stops, choose **Keep a
copy** again to fetch only the missing chunks. If browser storage is full,
free some space first. **Remove copy** clears a full or partial copy on
this device. The file cache keeps saved copies when it makes room for
other files.

Choose **Publish to chat or feed** in a recording's menu or **Save and
publish** in the editor. Add a title, chapters or captions, then
choose **Publish** to put the video in the message box. Review it and send
the message. In an open chat or feed, the watch link points to that entry.
Viewers can copy a link at the current time or open a timestamped reply
in the original conversation.

Add chapters by timestamp when publishing or add them at the editor
playhead. The editor adjusts chapter times for edits to the video.
Import WebVTT or SRT captions when publishing to enable closed captions and
a searchable transcript that seeks to each matching line.

**Watch Later** and named playlists save video links. **Continue Watching**
restores playback progress. A row shows how far you got when the duration
is known. As rows come into view, the library loads up to four posters at
a time. It checks the copy on this device first, so saved posters also
work offline. The play icon stays in place until a poster for that file
and account is ready.
Your library follows your account across devices. Choose **Keep a copy**
separately on each device for offline use.

Use **new capture** on the Recordings screen, the **New capture** command of
`Ctrl+K`, or a direct chat to record without a call; it opens in the right
panel.
Select a camera, microphone, screen or window, and screen audio, and preview
camera only, screen only, or a screen with the camera beside or over it. The quality
from Settings > Recordings appears beside the storage location as one line,
`1080p30 · browser storage · change`; `change` opens that section. While
recording, the panel header shows the time and size. Closing Capture while
recording, also through `change`, asks whether to stop. A finished capture started from a direct chat adds a **captured** card
there.

On app start, a recording left open after a crash is marked **Interrupted**.
The app recovers the stored file size and duration
and fills in the existing WebM duration field. If the file does not provide
timing, the library uses the last saved duration. Each active or paused recording
holds a browser lock, so opening
another tab leaves it alone. Interrupted recordings can be played, renamed,
deleted, and exported. Recording and startup repair require browser Web Locks
and async OPFS in the Service Worker.

Phones show the active tile above a horizontally scrollable strip with the
controls above the safe area. The bar is one row with mic, camera, react, more,
and leave, without labels; share, record, people, and chat are the first group
of the `more` menu with their state (`Stop sharing`, `● Recording 12:31`,
`People · 3`, `Chat · 2 unread`). Menus, Chat, and People open as bottom
sheets. Back closes the sheet, then returns to the mini call. The camera menu switches
between front and back cameras. On Android and iOS the camera pauses while
the tab is hidden and resumes on return. The call requests a screen wake lock
when available. Nearby joins and leaves share a toast for calls of up to eight.
Screen readers also announce raised hands and host requests.

Tile options open with the ellipsis, keyboard focus, or touch long press.
The ellipsis on a People row, shown to everyone, opens the same menu for that
person. The menu offers pin, full screen, audio only, stats, and local volume from
0–200%. Volume is remembered per peer for all their microphone and screen
audio tracks. Boost uses Web Audio; a visible notice explains a 100% limit
when unavailable. Recording will have an independent audio mix. Escape closes
the menu and returns focus. The `more` menu toggles stats for all remote tiles.
Tap the connection bars on one tile to see its stats. While the link opens,
the tile shows `connecting` or `reconnecting`. The stats show the ICE state,
TURN configuration and relay policy when available. After connection, the
bars use RTT and loss. Stats include bitrate, codecs, video size, frame rate
and candidate types where available, reusing the bandwidth policy sample.

## STUN and TURN

STUN and TURN are metaice behind the `rtc` group. impress owns the sockets.
`application/config/metaice.js` keeps the host, external servers, secret, and
port that build the ICE server list.

- `XXII_PORT` defaults to `8000` when unset. It is the `api` group port.
- `XXII_ICE_PORT` defaults to `3478` when unset or empty. It is the `rtc`
  group port over UDP and TCP, and the port in the ICE server list. `0`
  means port `0`.
- `XXII_TURN_SECRET` defaults to empty. Empty turns TURN off and leaves STUN
  on.
- `XXII_TURN_PUBLIC_ADDRESS` defaults to empty when unset. It is the numeric
  relay address.
- `XXII_TURN_PRIVATE_PEERS` defaults to `false`. Exactly `true` sets
  `allowPrivatePeers`. Anything else, including unset, is `false`.
- `XXII_STREAM_ALLOW_HTTP` and `XXII_STREAM_ALLOW_PRIVATE` default to
  `false`. Exactly `true` lets the WHIP relay use `http:` for loopback hosts
  and reach private addresses (`application/config/stream.js`; for tests and
  a local media server).

The same server can run as the `metaice` CLI: `metaice [config]`. The
config is a `.js` or `.json` options file. `SIGINT` and `SIGTERM` exit 0.
A failed listen exits 1.

Open the ICE port for UDP and TCP and the relay range for UDP. The default
relay range is `49160-51159`. Open the TLS port only when TLS is configured.

Settings > Network still holds public STUN, user servers, and force relay.

## Releases

Set the displayed version in `application/static/manifest.json` for each
release. Start `node server` from a complete application checkout. It writes
`application/static/release-v11.json` with the release ID and a SHA-256 digest
for each shell asset before starting Impress. A deployment that ships the
descriptor for its worker contract can use a read-only static directory.

- The worker verifies every shell asset and publishes the new release only
  after the cache is complete. Each tab keeps its HTML, scripts, styles, and
  manifest on that release across service worker restarts.
- Navigation waits up to three seconds for a release check, then uses the
  latest complete cache. First-time setup and a hard reload that bypasses the
  worker require a connection.
- The worker discards abandoned partial caches and retains complete releases
  used by open tabs. It broadcasts updates after publication. Tabs check on
  startup, reconnect, foregrounding, and every 30 minutes.
- When the worker contract changes, open tabs keep using their current worker
  and its cached release. Close every XXII tab and installed app window for
  that origin, then open XXII again to use the new worker.
- An idle tab can restart when an update is ready. Calls and streaming, media
  recording, file transfers, active editors, open dialogs and unsent attachments
  postpone restart. Chat drafts are saved locally. The version button below
  Settings applies a ready release or checks for updates.

## Sync

The Service Worker owns one GlobalStorage database in OPFS. Tabs read
from it and submit commands to it. The node keeps each chat as a list of
signed entries. A device checks the pages it reads against the list head
and keeps a local copy. It can fetch attachments on demand.

Open, ordinary and closed chats use the same list format. An ordinary
chat restricts reading to its members. A closed chat also seals the
content for them. In a feed, only owners and administrators publish posts.

In **Settings → Network**, the managing device can approve a new upstream.
The device keeps its storage uplink. For a contact on another node,
the worker opens a connection per conversation, checks the identity
and store from the invitation and closes idle connections first. A
transfer to one contact can run while a call uses the same node.
A changed identity stops delivery and leaves waiting items in place.
After a restart with your node offline, the worker can still reach a
contact through the verified invitation. If your node withdraws service,
the worker closes guest connections and remembers the withdrawal offline.

Each authenticated browser connection verifies the node's signature on a
fresh challenge bound to the endpoint, the session and the storage replica.
The installation pins the first verified public key for its selected origin.
If that key changes, Network settings display the previous and replacement
fingerprints. The managing device can use **Switch node** at the same
endpoint after independently checking the replacement with the operator.
The previous pin and its synchronization state remain part of local history.

To obtain the fingerprint on the node, stop the server, set `XXII_DATA` to
its data directory and run this from the XXII checkout.

```sh
node <<'NODE'
const { join } = require('node:path');
const { openFiles, KeyStore, digest } = require('globalstorage');
(async () => {
  const files = await openFiles(join(process.env.XXII_DATA, 'globalstorage'));
  try {
    const pem = await new KeyStore(files).export('xxii-node-identity', 'pem');
    console.log(await digest('xxii:node:key:1', pem));
  } finally {
    await files.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
NODE
```

In **Settings → Profile → Linked devices**, choose **Link** to show a QR code,
invitation link, and short code. Open **Use an invitation** on the other device
to enter a link or code or scan the QR. Linking merges eligible personal data
automatically after device verification. Under **Sync and storage**, use
**Full** for normal file caching or **Lightweight** to retain media on demand.
**Local** pauses personal sync.
Membership permissions and administrative authority come from the signed
membership chain.

The tab holding the `xxii:mesh` lock announces its authenticated device ID and
handles WebRTC links. Either device can call the other and download
attachments over sealed Metacom streams. Both can download at once and
cancel independently. The Service Worker authorizes each binary reference
and verifies incoming ranges. A ranged `HEAD` request returns the range
headers without starting a download. The watch page exchanges verified file
chunks with other viewers over a separate WebRTC data channel.

### Node access

An account is created freely on a device, but a node serves it only after an
administrator of the node accepts it. The person asks for access with a
short note in **Settings → Node access** and sees the state of the request.
Administrators see requests and accounts in the same section and accept,
refuse or withdraw service. A decision reaches the person without a reload.
After a withdrawal the account can download its own data for 30 days, without
writing, calls or the relay.

`XXII_NODE_ACCESS=public` lets signed-in accounts read open chats and feeds
before acceptance. Anyone with a valid video link can watch on a public
node even when the person who made the link is offline. A private node,
the default, shows only the request and its state before acceptance.
Administrators are the accounts in `XXII_NODE_ADMINS`.
They are always accepted, and decide from the device that manages their
account. **Settings → Node access** shows the Person ID to put there. The node
warns in its log when it is private and has no administrators.

An administrator can show or hide an open chat or feed in the catalogue
with `chats/list`. Listing changes what people find through
`chats/catalogue`. The chat's mode, writers and roster determine access
along with the account's standing on the node.

### Mesh and worker interfaces

| Call                                             | Handled by | Description                                                        |
| ------------------------------------------------ | ---------- | ------------------------------------------------------------------ |
| `chats/append`, `read`, `heads`                  | server     | Append signed entries, read pages and check list heads             |
| `blob/transfer`, `files/linked`                  | server     | Grant access to one file through an entry or a link                |
| `presence/announce`, `list`                      | server     | Peer coordinates and presence                                      |
| `signal/send`                                    | server     | WebRTC signaling to a peer by id                                   |
| `video/announce`, `leave`                        | server     | Join or leave a group of viewers of one file                       |
| `video/signal`                                   | server     | WebRTC signaling between members of the same video swarm           |
| `globalstorage/prepare`, `writeRanges`, `finish` | server     | Authorized resumable binary publication                            |
| `globalstorage/manifest`, `readRanges`           | server     | Authorized attachment range download                               |
| `chat/page`, `send`                              | worker     | Read the local list and queue outgoing entries                     |
| `direct/list`, `request`, `accept`, `invite`     | worker     | Read and write authorized direct conversations                     |
| `xxii:client`, `xxii:ring`                       | worker     | Notification source identity and incoming ring fallback            |
| `xxii:notify`                                    | worker     | Message notification; the click answers a tab with `xxii:open`     |
| `cache/check`                                    | worker     | Check and install a new version                                    |
| `sync/deliver`                                   | peer       | Protected peer state delivery                                      |
| `peerfiles/have`                                 | peer       | Check availability of permitted ciphertext objects                 |
| `peertransfer/open`, `release`                   | peer       | Obtain or release a grant for one blob                             |
| `peertransfer/manifest`, `readRanges`            | peer       | Read its manifest and stream authorized ranges                     |
| `peerbinary/manifest`, `readRanges`              | worker     | Verify the grant and stream a bounded range from local storage     |
| `xxii:file:1` data channel                       | peer       | Exchange chunk availability, requests and bytes                    |
| `CallSession` event `stats`                      | call tab   | Per-link RTT, loss, streams and candidates sampled once per second |
| `call/update`                                    | server     | Updates endpoint mic, camera, screen, hand, and lower-third title  |
| `call/host`                                      | server     | Admin actions including `stage` and `joinBackstage`                |
| `reaction` peer message                          | call link  | One emoji from the reaction set, at most 3 per second per sender   |
| `hint` peer message                              | call link  | Rendered slot size, frame cap, and camera audio-only request       |
| `ice/servers`                                    | server     | ICE server list for the call tab; host is location.hostname        |
| `GET /recordings/<id>/<file>`                    | worker     | Local playback and downloads with byte ranges                      |
| `repair`                                         | recorder   | Recover interrupted recordings on app start                        |

## Testing

- The unit, smoke, browser and media suites give each file 15 minutes.
  If a file times out, the runner names it, stops its processes and
  continues with the next file. The suite reports failure.
- The tests need Node.js 24 too. Node.js 22 ends
  `test/worker-session-logic.js` early, because its test runner does not wait
  for a pending `AbortSignal.timeout()`; the application is not affected.
- `npm test`: lint and types
- `npm run test:app`: application tests in impress test mode
- `npm run test:calls`: headless Chrome with fake camera, microphone, and
  screen capture for call scenarios
- `node --test test/turn-revocation.js`: a removed device loses its TURN relay,
  and stays without it after a restart; guests of one address share a relay name
  until the link of the last one is withdrawn
- `node --test test/ice.js`: STUN and TURN URL checks. Calls network
  settings keep public STUN off by default, store user servers, and can
  force relay
- `node --test test/mesh-auth.js` checks authenticated links and
  attachments on one and two nodes. It checks direct receipts, audio
  both ways, simultaneous calls, decline, blocking and disconnection
- `npm run test:browser`: the chat scenarios and `test:calls`; tabs, chats,
  menu reactions that toggle, quoted replies, thread selection, message
  toolbar, edit, delete, forward, copy link, picking, pins, feeds opened
  in place, keyboard selection, `Esc`,
  `Ctrl+K`, drafts, swipe and long press,
  offline writes, OPFS,
  automatic WebRTC links, direct messages, files through the server and
  peer to peer, image previews and viewer, group sync and relayed
  reconnection without server, clearing device data and an automatic update to
  a new version and back in headless Chrome;
  `test/call-scenarios.js` runs the Chrome call scenarios (media both ways,
  mute and camera, a third participant, liveness, and resume after restart);
  `test/call-ring.js` rings a direct call in two tabs, declines to a missed
  card, and accepts into one link each way; real mouse and keyboard gestures
  check permission timing, one pending prompt, and granted/denied states;
  `node --test test/call-notifications.js` checks notification click focus
  priority, app window matching, source identity, and permission failures;
  native permission prompts and OS notification clicks need a manual check;
  `node --test test/media-capture.js` checks capture cleanup, focus, mode,
  cancellation, local-only slots, and stale picker results;
  `test/call-media.js` checks screen video and audio, stop, local capture,
  and sharing inherited by a later participant (scenario 7);
  `node --test test/media-policy.js` checks bandwidth rows, hint validation,
  scaling, adaptation timing, sender controls, audio-only and view visibility;
  `test/call-bandwidth.js` checks four-person bitrate, hidden tile pause and
  restoration, and both camera directions in audio-only mode (scenario 8);
  `node --test test/call-speaker.js test/call-layout.js` checks speaker hold
  clocks, candidate stability, layout geometry, filtering and pin priority;
  `test/call-layouts.js` checks layout controls, double-click pinning, screen
  Auto, hidden tiles, real remote speaking levels and the mini call;
  `node --test test/call-stats.js test/call-volume.js` checks stats deltas,
  missing fields, connection bars, peer volume storage, gain and cleanup;
  `test/call-tiles.js` checks menus, volume, restoration, real Chrome stats,
  screen audio and teardown;
  `test/call-controls.js` checks the call control bar: toolbar and arrow keys,
  the device menus, share and its pill, react and raise hand, record and its
  topbar indicator and the stop confirm, the `more` menu groups, layout and
  strip rows, the keyboard shortcuts dialog and `Ctrl /`, `Settings…`, the mini
  tile icons, picture-in-picture, the phone bar and its sheets, people and chat
  toggles, the People row menu, and the leave dialog;
  `test/menu.js` checks anchored menus: placement, flipping and clamping,
  keys and type-ahead, focus, one open menu, closing, the phone sheet with
  Back and swipe, and the People row menu;
  `test/call-turn.js` forces relay through the `rtc` group and checks
  that both sides select a relay pair while audio and video flow
  (scenario 9), and again through TURN over TLS on a port that also
  offers HTTP;
  `test/relay-logic.js` checks peer relay decisions and slot mapping.
  `test/call-relay.js` checks relay playback, recovery, limits, and cleanup
  when the direct link reconnects or the relay leaves (scenario 22);
  `test/call-link.js` checks link policy: without a token the visitor
  waits in the lobby until an admin admits them, a token joins, and a
  lock denies (scenario 10);
  `test/call-host.js` checks ask to mute, remove, and end for everyone
  (scenario 11);
  `test/call-hands-logic.js` covers hand order, reactions, membership toasts and
  screen reader announcements. `test/call-keys.js` covers shortcuts,
  keyboard menus and picture-in-picture. `test/call-settings.js` checks
  settings validation, migration and toast timing. `test/settings.js`
  checks the settings screen, profile row, deep links, Back, devices,
  appearance, storage and About. `test/app-settings-logic.js` checks the appearance
  settings, `theme.js`, the contrast of both themes, and that the light
  surfaces next to each other differ.
  `test/storage-usage-logic.js` checks the usage breakdown, the cancellable
  OPFS walk, and which keys a settings reset removes.
  `test/notifications-logic.js` checks the ring volume mapping, the message
  notification text, live-message filtering, and the worker handler and
  click route; `test/notifications-settings.js` checks the permission row,
  toggles, ring volume, call gates, and message notifications with hidden
  and visible tabs. `test/call-phone.js`
  checks saved defaults, push-to-talk, auto-lower, mobile controls and Back;
  `test/call-mirror.js` checks the mirrored self view and remote tile, the
  toggle without renegotiation, the stats path, and camera off (scenario 23);
  `test/sidebar-actions.js` checks leave, unsubscribe, remove, undo,
  `Ctrl+K` restore, collections, section expansion, pins, and tab sync, and
  `test/hidden-logic.js` checks the hidden store;
  `test/recording-route.js` checks byte ranges (scenario 16),
  `test/recording-repair.js` checks startup recovery and playback (scenario 17),
  `test/recording-export.js` checks explicit file export and download (scenario 18).
  `test/recording-editor.js` checks trim, cuts, edited playback,
  cancel, repair, and independent playback of the saved copy (scenario 24).
  `test/capture-logic.js` checks the solo layouts, and `test/capture.js` checks
  solo capture, OPFS storage, the direct-chat card, and source cleanup.
  `test/recording-logic.js` checks recovered duration and playback bytes at
  both sides of binary write acknowledgement, plus WebM duration headers.
  `test/studio-stage.js` checks stage moves, program picture and mix,
  the Studio preview, and new people joining backstage (scenario 20).
  `test/studio-layout.js` checks saved data, overlay placement and animation,
  comment clipping, ticker speed, and clip layout.
  `test/studio.js` plays a recorded scene cut, observes a hidden-tab fade,
  and checks saved settings, assets, the program music mix, call chat overlays,
  and audible clips in the recording mix.
  `test/whip-logic.js` checks destination validation, codec order, `Link` and
  `Location` handling, retries, and the health text. `test/stream.js` goes live
  to a local WHIP endpoint that hands the offer to another tab, and checks the
  token and `Origin`, received frames and audio, the `● LIVE` chip, `DELETE` on
  stop, and a retry after a `503`; a second run against an endpoint without
  CORS checks the server relay: no `Origin`, the token, frames, and `DELETE`
  through the relay (scenario 21). `application/domain/stream.test.js` covers
  the relay rules.
  `npm run test:app` reserves two different free ports and passes them as
  `XXII_PORT` and `XXII_ICE_PORT`, then runs `MODE=test node server.js`, so
  it does not bind `8000` or `3478`. The browser harness picks free
  `XXII_PORT` and `XXII_ICE_PORT`
  (not `0`, and not a port it found busy) and opens that api port
