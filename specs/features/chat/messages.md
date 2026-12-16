# Messages

Code: `chat.js` (records and rules), `chat-timeline.js` (rows),
`message-notice.js`, `pick-bar.js`, `domain.js` (actions).

## Record

The client generates a fresh UUID for each message, comment, post and
forwarded copy. A forward points to the original ID in `forwarded`.
Edits, deletion and replication keep the object's ID. The
[uniqueness rule](../../adr/003-records.md) applies across chats and devices.

| Field                            | Meaning                                                             |
| -------------------------------- | ------------------------------------------------------------------- |
| `chat`, `author`, `nick`         | Where, the account id, the nick at that time                        |
| `content`                        | Markdown source, up to 4 096 characters                             |
| `timestamp`, `edited`, `deleted` | Times in milliseconds                                               |
| `replyTo`, `quote`               | The answered message, a quoted fragment of up to 300 characters     |
| `forwarded`, `origin`            | The id of the original and the nick of its author                   |
| `mentions`, `pinned`             | Mentioned accounts, pinned for everybody                            |
| `proof`                          | Signature of the author's device over the fields that cannot change |

- `quote` needs `replyTo`, and `origin` needs `forwarded`.
- A post in a feed has `feed` and `title`, and up to 65 536 characters of content.
- `author`, `chat` and the fields that bind a reaction, vote or file to its message
  cannot change after the record is created.
- The application checks `proof` against the membership of the account. A message
  whose author cannot be confirmed is marked.

## Row

The timeline sorts entries by time. At the same time, messages come first,
then calls, then recordings. A feed shows posts and keeps their comments
in the reply threads. Followed threads from one chat share the same view
of its messages each time the list is drawn.

Nick on the left, time on the right. On hover the toolbar takes the place of the
time: reply, share, forward, edit, delete, select, `⋯`. Consecutive messages of one
author in one thread are grouped. A touch screen keeps the time and uses a long
press.

## Menu

Opens with a right click, `⋯`, a long press, or `Enter` on a selected message. It has
the reactions, then Reply, Quote, Thread, Share, Forward, Edit, Delete, Select, Pin,
Bookmark, Follow thread, Copy text and Read aloud; Edit and Delete only for own
messages. A post has Open post instead of the reply items. During a call with the
studio on it has **Show on screen**.

## Actions

| Action  | Behaviour                                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------------------------- |
| Share   | Copies `/?chat=<id>&message=<id>`. Opening it shows the chat and scrolls to the message when it is loaded             |
| Forward | A copy with text and files in another chat or direct conversation, marked `from <nick>`. Feeds cannot be a target     |
| Edit    | In the row itself. The composer keeps its draft, the message shows `edited`                                           |
| Delete  | After a question. `content` becomes empty, `deleted` is set, the pin is removed                                       |
| Select  | A click toggles, `Shift`+click adds a range. The bar copies `nick: text` lines, forwards, or deletes when all are own |

- A deleted message stays as `message deleted` while its thread contains
  a live reply, even several levels down. It has no menu and adds nothing
  to the unread count. A branch of deleted messages disappears when its
  last live reply is deleted.
- A forwarded file reaches the target only if this browser has its bytes.

## Reactions

A reaction is a record of its own for a message, an author and a name, with
`active`, so a second click takes it back. The names and signs are in `REACTIONS`
in `chat.js`:

👍 ❤️ 😂 😮 😢 🔥 🤔 💯 👎 🤯 🤷 ⚡️ 🚀 👏 🤬 🧐 🧠 🤖

A message shows the reactions it has; a hover shows who reacted.

## Votes

`- [ ] Option` in a message or post is a choice. Each account has one vote per
choice and can select several. A vote is bound to the label and its occurrence in
the text, so editing the text around it keeps the totals. Votes for renamed or
removed choices are shown under **Votes for previous options**.

## Files

Up to 10 MB each. Equal bytes are stored once in a channel. Images have previews,
voice and circle messages have a player. In direct conversations files are
encrypted: [protocol](../accounts/protocol.md).
