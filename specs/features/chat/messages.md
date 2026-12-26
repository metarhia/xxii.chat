# Messages

Code: `chat-window.js` (the loaded part of a chat), `chat.js` (rules),
`chat-timeline.js` (rows), `message-notice.js`, `pick-bar.js`, `domain.js`
(actions).

## Entry

A message, post, call card or recording card is one entry of the chat's
list, named by its `opId`. Edits, deletion, reactions, votes, pins and the
end of a card are later entries with the first one as `target`
([data model](../../../docs/architecture/data-model.md)). Comments of a
post are a list of their own.

| Body field                     | Meaning                                                         |
| ------------------------------ | --------------------------------------------------------------- |
| `content`, `nick`, `timestamp` | Markdown source up to 4 096 characters, the nick, the time      |
| `replyTo`, `quote`             | The answered message, a quoted fragment of up to 300 characters |
| `forwarded`                    | `{ chat, op, nick }` of the original                            |
| `mentions`, `files`            | Mentioned accounts, attached files                              |
| `title`                        | The title of a post                                             |

- `quote` needs `replyTo`. Text is stored in NFC.
- A post has `title` and up to 65 536 characters of content.
- Only the author edits a message or ends a call or recording card.
  Authors can delete their messages, cards and `profile` entries.
- Owners and admins of open chats, feeds and ordinary groups can also
  delete those entries by other people. Comments use the parent chat's
  roster. Node administrators can delete in open chats and in comments
  on open feeds from the device that manages their account. The node
  accepts deletions of feed posts only from an owner or admin of the
  feed. Direct chats and closed groups have no such moderation.
- Only the deleting account can restore an entry. Between nodes a sent
  deletion is final.

## Loading

An open chat keeps up to 500 entries. A direct page covers up to 100
messages and cards with their changes. Elsewhere a page covers 100
list positions including changes such as pins. The newest page comes first.
The worker [fills each direct chat](two-nodes.md#the-whole-history-on-a-device)
in the background. This never marks a message read.
**Load older messages** and **load newer messages** at the
ends, and the arrow keys at the first or last message, add a page and drop
one from the other end. The message on top of the view stays in place. A
link, a quote or a search result outside the loaded part loads the page
around its message, and **Jump to latest** loads the newest page again.
The newest page keeps receiving messages when a missing entry arrives
during a read. A tab showing an older page stays in place.

- A reply whose parent is not loaded shows `reply to an earlier message`.
- A message whose key is not on this device yet shows `can not be read: its
key is not here yet` until the key arrives.
- When positions of the list can not be loaded now, a notice says that some
  messages are not on this device. When the node changed the history of the
  chat, a notice says so; the messages stored here are kept and loading
  stops.

## Row

Direct chats use signed `timestamp` then ascending ASCII `opId` for messages
and cards, including waiting ones. A late message goes into its day and
keeps its place on confirmation. Changes wait for their targets and use
[the same rules on both sides](two-nodes.md#what-people-see). The read
mark uses the highest local position shown, even above the bottom row.

Other timelines use the position in the list. Waiting and unconfirmed
entries come last. A feed shows posts and keeps their comments in the
reply threads. A post card counts its comments from the summary of their
list; the tab asks the summaries for the posts of the loaded pages, 100 at
a time, so the count is there after a reload too.

Name on the left, time on the right. On hover the toolbar takes the place of the
time: reply, share, forward, edit, delete, select, `⋯`. Consecutive messages of one
author in one thread are grouped. A touch screen keeps the time and uses a long
press.

## Names

The `nick` of an entry is a claim of its sender. Rows, post headers,
quotes, notices, copied lines and forwards name the account instead:

1. the name this person gave the contact (personal collection `contacts`);
2. otherwise the nick of the account's own `author` record;
3. only when there is none yet, the nick of the entry.

- Names are compared after NFKC, without format characters, in lower case
  and with Cyrillic and Greek letters that look Latin read as Latin. A
  name equal to that of a contact, of this account or of another author
  loaded in the chat gets a mark: `·` and the first 6 characters of the
  account id. A contact keeps its name unmarked unless another contact
  has the same one.
- A quoted fragment is compared with the plain text of the message it
  names. When the text is not in it, or the message is not loaded here,
  the box says `not in the quoted message` or `quoted message is not
here` instead of an author.
- A forwarded message shows `from <origin>, says <sender>`: the origin is
  what the sender claims.
- A mention link shows the name of the account it opens, whatever its
  text.

## Menu

Open the menu with a right click, `⋯`, a long press or `Enter` on a
selected message. It has reactions, Reply, Quote, Thread, Share, Forward,
Edit, Delete, Select, Pin, Bookmark, Follow thread, Copy text, Read aloud
and [Check this message](signed-history.md#messages). Only the author
gets Edit. A moderator also gets Delete for other people's messages.
During a call with the studio on, a comment has **Show on screen**.

The post menu starts with **Open post** and offers Edit to the author.
On the card and in the open article, only current owners and admins of
the feed get **Delete**, including for their own posts. The card omits
Reply, Quote, Thread, Share, Forward and Select.

## Actions

| Action  | Behaviour                                                                                                         |
| ------- | ----------------------------------------------------------------------------------------------------------------- |
| Share   | Copies `/?chat=<id>&message=<opId>`. Opening it shows the chat and loads the page around the message              |
| Forward | A copy with text and files in another chat or direct conversation, marked `from <nick>`. Feeds cannot be a target |
| Edit    | In the row itself. The composer keeps its draft, the message shows `edited`                                       |
| Delete  | After a question. Hidden at once. **Undo** cancels the waiting deletion                                           |
| Select  | A click toggles, `Shift`+click adds a range. The bar copies `nick: text` lines, forwards, or deletes when it may  |
| Send    | The composer empties at once, the stored draft when the message waits in the outbox. Several can wait             |

- Deleting a message of somebody else asks first and says that it goes
  for everybody. **Undo** works as for own messages. In an open chat the
  row says `message deleted by a moderator`. In an ordinary group it
  names the person who deleted it, for example `message deleted by @anna`,
  or says `message deleted by you`.
- A deleted post shows the same notice on the card and in the article.
  The card still opens the comments, which have their own list.
- A deleted message stays as `message deleted` while its thread contains
  a live reply, even several levels down. It has no menu and adds nothing
  to the unread count. A branch of deleted messages disappears when its
  last live reply is deleted.
- For an outgoing message or post still shown as pending, **Delete**
  first tries to cancel the send. If the outbox can no longer cancel it,
  the tab queues the deletion without waiting for confirmation.
- The deletion waits in the outbox for seven seconds, also when the tab
  closes. Clicking **Undo** in the five-second notice cancels it there.
  A sent deletion between nodes is final. On one node, **Undo** on the
  own deleted row sends a restore until
  one minute before an hour after the deletion. Then the node erases the
  message with its edits, reactions and votes, and it leaves the page.
- A file is forwarded when its bytes can be read on this device; files of
  direct conversations are not forwarded.
- A draft goes to the other own devices when its chat is left, the
  composer loses focus or the page closes, not while typing. Each chat has
  one draft: the one written later holds.

## Sending

`chat.send` stores the message in the worker's outbox and returns; sealing,
signing, uploads and retries follow there. If storing fails, the text,
files and quote return to the composer with a notice.

In a direct chat the worker sends each signed, sealed entry straight to
the linked devices of the contact and to the author's other linked
devices, with the waiting key if needed. Edits, deletions, reactions and
votes take the same path and can arrive before their message. The worker
also sends the same entry to the node for history and other devices.
Neither path waits for an answer from the other.

| State                         | Row                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| sending                       | Dimmed text and `sending`                                                                                                       |
| preparing, sending with files | `preparing 40%` while its files are sealed, `sending 40%` while they go to the node, with **Cancel**                            |
| waiting                       | `the server has no room, waiting`, `waiting for a connection`, `waiting for its key` or `waiting while the contact is blocked`  |
| stored by the node            | `sent` in a direct chat without a direct receipt, `read` once the contact has read it                                           |
| delivered directly            | `delivered directly` once a device of the contact acknowledges keeping the entry                                                |
| not sent                      | A red background, the reason, **Send again** and **Cancel**; `not sent: the chat could not be created` after a refused founding |
| not confirmed yet             | A grey background and `not confirmed yet`: given by the author's device, not yet in the list                                    |

Direct delivery survives a restart and can precede or follow node storage.
A failure or a read receipt takes precedence on the row. A copy on another
device of the author alone does not count as delivery.

The receiver sees one message per operation. The stored copy confirms a
message received over the link in place. Unread counts and notices follow
the stored history once. Unconfirmed messages expire after 7 days or when
the device is refused. A linked author can withdraw a cancelled or refused
entry. Outside direct chats messages go when the author stops offering them.
Before confirmation the worker can open an attachment using the verified
entry received from the author's device and its matching file key.

After an author removes their photo, the next message they send in a chat
also updates their `profile` there, even while their personal list is syncing.

The share follows the worker's `protectedfiles/sending` at most four times a second
and changes only the note of that message; after a reload it goes on from
`protectedfiles.state()`. A file that downloads shows `waiting to download`
or `downloading 40%` on its card in the same way, from
`protectedfiles/progress`. A stopped upload leaves plain `sending`.

A message refused because the clock of this device is wrong says so, and a
notice asks once to set the date and time. Deleting a message that waits in
the outbox cancels it.

## Search

Search in a direct chat covers the whole copy on this device, even
offline. It finds the current text of edited messages and skips deleted
ones. **more results** continues the search. The tab keeps up to 500
matches at a time. In other chats search covers loaded messages and
offers to load an older page at the end. A click on a result closes
the search and shows the message.

## Reactions

A `react` entry holds the whole set of an account's reactions to a message,
so a second click sends the set without that name. The names and signs are in
`REACTIONS` in `chat.js`:

👍 ❤️ 😂 😮 😢 🔥 🤔 💯 👎 🤯 🤷 ⚡️ 🚀 👏 🤬 🧐 🧠 🤖

A message shows the reactions it has; a hover shows who reacted.

## Votes

`- [ ] Option` in a message or post is a choice. Each account has one vote per
choice and can select several; a `vote` entry holds all choices of the account.
A vote is bound to the label and its occurrence in the text, so editing the text
around it keeps the totals. Votes for renamed or
removed choices are shown under **Votes for previous options**.

## Pins

Pin and Unpin are in the menu. The pins panel (`Ctrl`+`P`) lists the pinned
messages of the chat that are not deleted, in the order of their pins, 64
from `chat.pins` at a time; **more pinned messages** adds the next page, so
pins outside the loaded part are there too. A change of an entry of the
chat loads the list again. A click shows the message, **unpin** removes the
pin.

## Files

Up to 10 MB each. Equal bytes are stored once in a channel. Images have previews,
voice and circle messages have a player. In direct conversations files are
encrypted: [protocol](../accounts/protocol.md). The worker serves every file
at `/protected-files/` with `Content-Security-Policy: sandbox`; an SVG file
is offered as a download and has no preview.

## Speech

Cancelling a voice or video message stops any tracks the browser supplies
after cancellation, even if the language check is still pending.

Voice notes are transcribed while they are recorded, a received voice or
video file has **Transcript**, the composer has dictation, and a message
has **Read aloud**. All four use the speech of the browser.

- Closed groups and direct chats: recognition runs only with processing on
  the device (`processLocally`) and reading aloud only with a voice of the
  device (`localService`). Audio and text never go to a speech service of
  the browser's maker by themselves.
- When the device has no such speech, the person is asked once, in plain
  words, whether the audio or text may go to the company that makes the
  browser. The answer is the device setting **Browser speech service in
  closed chats** (Settings, Media), off until the person allows it.
- Ordinary groups, public chats, feeds and comments: speech on the device
  is used when there is one, the browser's service otherwise.
- Transcripts in the video library use only speech on the device.
