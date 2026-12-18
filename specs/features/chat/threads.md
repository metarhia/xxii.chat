# Threads

Code: `replies.js` (pure functions), `chat-thread.js`, `domain.js`.

## Model

- A thread is a message with at least one reply, and all replies to it at any
  depth. `replyTo` links a reply to what it answers.
- `rootOf` walks up to the first message without a parent. If a parent is not
  loaded, the last known message counts as the root. A cycle ends the walk.
- In an open post the post itself is the top, and the threads are its comments. The
  post has no colour and is never dimmed.

## Colour

Each thread has one of 32 colours, taken from a hash of the root id. Two threads can
have the same colour; selection tells them apart. The colour is used for

- the nick of the author and a 6 px stripe on the left of each row,
- the reply counter of the root, which has an arrow and the number of replies.

A message outside threads has neither. Each colour has a contrast of at least 4.5:1
against the background in the dark and the light theme; `--thread-0` to
`--thread-31` in `default.css`.

## Reply

| Way                                                        | Result                                     |
| ---------------------------------------------------------- | ------------------------------------------ |
| Reply button, `R`, double click or tap, swipe to the right | A plain reply without a quote              |
| The same with text selected inside the message             | A reply with that text as the quote        |
| `Quote` in the menu                                        | The selected text or the start of the text |

A swipe has to start at least 24 px from the left edge. A quote is one line above the
reply, and a click on it goes to the quoted message; `↓ back` returns after a far
jump.

## Selection of a thread

| Input                                                                              | Result                                             |
| ---------------------------------------------------------------------------------- | -------------------------------------------------- |
| Click on a thread message, the counter of a root, a quote, or `F`                  | Selects the thread; that message is the chosen one |
| Click on another message of the thread                                             | Becomes the chosen one and the target of the reply |
| `‹` `›` in the bar, `[` `]`, `↑` `↓`                                               | Previous and next message of the thread            |
| Click on a message of another thread                                               | Switches to that thread                            |
| Click on the chosen message again, outside the thread, `✕`, `Esc`, Back on a phone | Ends the selection                                 |

- Rows outside the thread are dimmed and their stripes darkened. Rows inside have one
  shade of the thread colour, the chosen row a stronger one.
- The bar above the messages shows the position, for example `2 of 6`.
- The composer answers the latest message of the thread, or the chosen one.
- A thread covers the loaded messages; its first loaded reply to a message
  that is not loaded shows `reply to an earlier message`.
- After a jump or a step the end of the selection returns to the earlier scroll
  position.

## Replies to me

`↩ N` in the header and the chat list counts unread replies to own messages in the
entries loaded on this device. A click opens the chat and selects the thread of the
oldest loaded one; the next click goes to the next one.
**Follow thread** collects threads under **Collections**.
