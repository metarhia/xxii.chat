# Chat

Messages in chats, groups and direct conversations, posts in feeds,
threads, message actions and Markdown.

| Page                                   | Contents                                                         |
| -------------------------------------- | ---------------------------------------------------------------- |
| [messages.md](messages.md)             | Message rows, actions, deletion, forwarding, reactions, votes    |
| [two-nodes.md](two-nodes.md)           | Direct chats on two nodes, invitations and guest access          |
| [threads.md](threads.md)               | Replies, threads by colour, selection of a thread, quotes        |
| [groups.md](groups.md)                 | Chats, groups and feeds: founding, following, catalogue, members |
| [markdown.md](markdown.md)             | Blocks, inlines, highlighted code, limits and safety             |
| [signed-history.md](signed-history.md) | Records of periods the node signs, findings, checking a message  |

What a user sees is described in the [README](../../../README.md#features).
Entities, scopes and where records are kept:
[data model](../../../docs/architecture/data-model.md). Who may write:
[server API](../../api/server.md).

## Decisions

| Topic    | Decision                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------- |
| Order    | The chat is one sequence of messages in time order. Replies stay in it, there is no separate thread view |
| Threads  | Shown by the colour of nicks and stripes. A click selects a thread and dims the rest                     |
| Quotes   | Only when a person asks for one. A plain reply shows no quote                                            |
| Actions  | A toolbar on hover, a menu by right click or long press, keys for a selected message                     |
| Deletion | The content is erased and the record stays, so a thread keeps its shape                                  |
| Markdown | Stored as typed, parsed when shown. Raw HTML is text and images never load by themselves                 |
| Own code | The Markdown parser and the highlighter are part of the application, without npm packages                |
