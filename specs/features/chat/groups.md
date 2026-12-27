# Chats, groups and feeds

Inside there is one kind of chat, `chat:<mode>:<id>`. People see three:
an open chat where everybody writes is a **chat**, a chat of invited
members is a **group**, and a chat where only owners and admins write is a
**feed**. A group is a chat of named members with roles. The node rules are in
[server API](../../api/server.md#chats-with-members), the device side in
[worker API](../../api/worker.md). The tab code is
[`chat-groups.js`](../../../application/static/chat-groups.js). Without the
node, a device gives its own waiting entries of a group only to the
accounts in its roster ([peer API](../../api/peer.md#frames-of-sync)). A
group created while the node is away reaches the own other devices only
after the node has it: until then they have no roster of it.

## Creating

**New chat**, **New group** and **New feed** (+ in the sidebar) open one
dialog. It asks for a name, an optional description and picture, and the
same two questions for all three. **New group** starts with "Invited
people", **New chat** and **New feed** with "Everybody". Both answers are
fixed at creation, and the dialog says so. A feed founds the chat with
writers `leaders`, the others with `all`.

| May the server read it? | Who may enter? | Result                                                               |
| ----------------------- | -------------- | -------------------------------------------------------------------- |
| Yes (default)           | Invited people | An ordinary group: new members see earlier messages                  |
| No                      | Invited people | A closed group: new members do not see earlier messages              |
| Yes                     | Everybody      | An open chat                                                         |
| No                      | Everybody      | Not offered: "anybody could enter and read it anyway", so it is open |

Choosing **No** selects "Invited people" and disables "Everybody" with that
reason. A feed keeps **No** disabled: "A feed is readable by the server:
its comments need it."

`chat.found` founds the chat and makes its creator the owner; the chat id
comes from that founding. An `about` entry then gives the name,
description and optional picture, cropped to 128 pixels square. The
founder follows an open chat or feed at once and the tab opens it; a group
opens with its members panel.

## Names and details

Every chat, group and feed takes its name, description and picture from
the newest `about` of an owner or admin. Without one it is "Chat", "Group"
or "Feed", and a closed group whose name needs its key is "Closed group".
The header shows `!name` for chats and `#name` for feeds. Owners and admins
change the description in the header and all details in the members panel.

Each `about` names in `target` the one it replaces: the summary's `prior`,
read when the dialog or the header editor opens. When another leader
saved meanwhile, the node refuses with `entry/prior`. The tab then names
who and shows both texts: "@eve changed the group details at the same time:
"Team: Plans". Yours were not saved: "Team: Mine"". When the newer one comes
from another own device it says "You changed the group details on another
device at the same time" and "The changes from this device were not saved".
The refused entry stays failed until the next save, which names the newer one.

## Following and the catalogue

An open chat or feed is in the sidebar while the account follows it or
has a role there. Following is the personal collection `subscriptions`,
`{ name, at }` under the scope, so all own devices follow the same chats.
The node tracks listeners for the current session. Each sign-in, including
one after linking a device, renews delivery for open and followed chats.
Use the bell in the header to follow the open chat or stop following it.
Hiding a chat that is only followed stops following it.

🔍 next to CHATS and FEEDS opens **Chats on this node**: the open chats an
administrator listed, 32 at a time with **Next page** and **Refresh**. Each
row opens the chat and has **Follow** or **Stop following**. An
administrator also sees **Hide from the catalogue**, lists an open chat
with **Show in the catalogue** in the row menu, and on a node with an empty
catalogue gets **Found the first chat**, which founds an open chat and
lists it. Without a chat in the sidebar the timeline says where to find or
start one, and the composer and the header tools are hidden.

A closed group takes at most 1,000 people, because one `keys` entry holds a
key for each of them. Its members panel says so only from 900 people on:
"950 of 1,000 people: a closed group takes no more", and at 1,000 "The group
is full" without the form to add people.

When sending in a closed group the device saves the message and shows it
as pending immediately. If the current roster or a member's key is missing
the message stays on the sending device. It goes out once the device knows
the roster and keys of all current members. Other people can be offline.

## Who can read

The members panel of every chat starts with its mode in words: open chats
and feeds are read by everyone and the server, feeds of invited members by
members and the server, comments as their feed, direct chats by the two
people, ordinary groups by members and the server, closed groups only by
members.

## Members

The members panel of a group shows the name, description and picture, the
own role, and the members in pages of 256 by account id. **Show more
members** reads the next page. The list is read again when a newer `members`
entry appears in the loaded part of the chat.

| Own role | Shown controls                                                  |
| -------- | --------------------------------------------------------------- |
| Owner    | Edit details; add, change and remove anybody; leave             |
| Admin    | Edit details; add, change and remove members and readers; leave |
| Member   | Leave                                                           |
| Reader   | Leave                                                           |

The controls follow `membersRule` of `chat-states.js`. A person is added
from the contacts or by the account id. The node must have accepted the
person and [hold their account list](../../api/server.md#chats-with-members).
Saving the details without a new picture keeps the old one: the `about` entry
names it in `picture` and sends no file, so it works also when the picture is
not on this device. Leaving asks first. The last owner is told to name
another owner first when all members are loaded; otherwise the node refuses
with `entry/owner`.

A refused `members` or `about` entry is shown as a notification and dropped
from the outbox. When two membership changes coincide, the tab retries
the refused `members` entry once with the newest `prior`. Saving group
details can replace a change made while the dialog was open.

| Code              | Text                                                                   |
| ----------------- | ---------------------------------------------------------------------- |
| `entry/admission` | This person is not accepted on this node or has not signed in here yet |
| `entry/role`      | Your role in the group does not allow this                             |
| `entry/member`    | This person is not a member of the group                               |
| `entry/owner`     | A group keeps an owner. Name another owner first                       |
| `entry/prior`     | The members changed at the same time. Try again                        |
| `chats/unknown`   | The group is not on the node yet. Try again                            |

## In the chat

- `members` and `about` entries are short notes in the timeline, such as
  "@anna added @boris" or "You created the group". They are not messages
  and do not count as unread. Each change is a whole sentence with three
  forms: about other people, by the reader ("You added @boris") and about
  the reader ("@anna added you"). An entry with several changes joins
  their sentences with " · ". The reader is never listed among the names:
  "@anna added you · @anna added @boris".
- In a closed group the entries from before joining have the code
  `chat/before-joining`. Each run of them is one note: "Messages from before
  you joined are not available".
- A reader has no composer. The bar above it says why.
- Owners and admins of an open chat, a feed or an ordinary group delete
  messages of others, as in [messages](messages.md#actions); node
  administrators may do so in open chats too, so the deleted message says
  "message deleted by a moderator" there. In a closed group only the author does.
- A removed member keeps the copy, sees that writing is over, and can
  delete the group from the device (`chat.forget`). A late summary from
  before removal cannot bring back the old role or a forgotten group.
- Calls use the same buttons and cards as other chats. A reader joins a
  running call and starts none.

## Requests

A group added by somebody else is a request until its membership is
accepted: `{ since }` under the scope in the personal collection
`accepted-groups`, so all own devices know it. Once contacts, blocked people
and that collection are loaded, the tab decides each new membership once: a
group added by a contact who is not blocked is accepted without asking and
opens as usual. A contact is a person in the personal collection `contacts`
or with an open direct chat; an author known only from chats is not one.
For an invitation from a stranger the worker remembers `waiting` on this
device's group head. Adding that person as a contact, closing the tab or
restarting the worker cannot open that membership. **Accept** writes
`since` to the shared collection and overrides the local wait. A different
`since` clears the old wait and the old adder.
After acceptance only `since` decides, so removing or blocking that person later
changes nothing. Who leaves and is added again sees a request again, because
the new membership has another `since`.

A request shows the name as text with initials, who added the account and
when ("Added by @eve on 2026-12-01 09:05"), **Accept** and **Leave**, and no
messages, picture or description: they come from a stranger. The tab opens
no window of a request, so nothing of it is read before it is accepted. It gives no notifications, rings or unread counts.

The worker reads nothing more of a request either. It asks the node only
for the `members` entry that added the account and for the `about` entry,
and takes the name only when the adder wrote it; a closed group's name
needs its key and stays unknown. It asks for no pages, keys, files or
member accounts beyond the adder, and its page shows no entries. It shows
at most 32 requests; the others are neither read nor shown until one is
accepted or left. A group whose adder is a contact, one the account
founded or joined itself, or one it accepted reads as usual at once.
After acceptance the open tab shows the first available page even if no
new messages arrive.

**Leave** sends the account's own removal with the roster position from
the group head. This lets the worker leave without loading the roster or
messages. The group disappears from the device when the node confirms the
removal, without a second question, also after a reload.

A request from a blocked person is not shown at all: no row, no entry in
`Ctrl+K`, no counts, and links to it are refused. It comes back as a
request when the person is unblocked. Before contacts, blocked people and
accepted groups are loaded, no request is shown.

## Sidebar

Feeds, chats and groups have their own sections, newest activity first,
with unread counts, mentions, pins, hiding and the row menu. A row shows
the picture of its `about`, else the icon or initials. A request shows `request` in place
of the time. `Ctrl+K` finds chats, groups and feeds. Forwarding and sharing a video offer the
groups where the account writes. Files of closed groups and direct chats are
not forwarded.
