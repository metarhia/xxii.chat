# Components

## Rules

1. A view is an autonomous custom element with the prefix `xxii-` in a module of its own. It builds
   its nodes once in the light DOM and then changes only what differs.
2. State comes in through properties and methods. An intent of the person goes out as a bubbling event
   with the same prefix, for example `xxii-settings-choose`.
3. An element does not call RPC, storage or WebRTC. Controllers do it: `domain.js` for the chat,
   `stage.js` for a call, `settings.js`, `recordings.js`, `studio.js`.
4. Listeners, timers and observers of an element start in `connectedCallback` and end in
   `disconnectedCallback`. Connecting it again works.
5. Sessions, tracks, the compositor and recorders belong to controllers, so moving or removing an element
   does not stop them.
6. Lists are matched by id, so rows, video elements, focus, selection and scroll position survive an update.
7. Text of people goes through `textContent` or the Markdown view, never through HTML strings.
8. Native controls come first: `button`, `input`, `select`, `dialog`, `video`.
9. Adjacent segments of a control have a small gap between their backgrounds.

Typings are in a `.d.ts` beside the module. All modules are listed in the
[repository index](../../../docs/architecture/repo-index.md).

## Menu

`Menu` in `overlays.js` is the only menu. It opens at a button, at the pointer, or for a lifted message on
a phone.

- Items are actions, checkboxes, choices in a group, headings, and a row of reactions. A disabled item
  shows the reason.
- `↓` `↑` `Home` `End` move, a letter jumps, `Enter` and `Space` choose, `Esc` closes and returns the focus,
  `Tab` closes and goes on.
- Returning focus during close does not trigger another dismissal.
- One menu is open at a time. It turns to the side with room, and closes on a click outside, a scroll behind
  it, or a change of the window size.

## Other shared parts

| Part             | Module                  | Use                                                 |
| ---------------- | ----------------------- | --------------------------------------------------- |
| Confirmation     | `confirm-dialog.js`     | Actions that delete something; cancel has the focus |
| Jump dialog      | `overlay-components.js` | `Ctrl+K`: chats, contacts, commands                 |
| Image viewer     | `overlay-components.js` | Pictures of a chat                                  |
| Toast            | `toast.js`              | Short notices, some with an action such as undo     |
| Rows of settings | `settings-rows.js`      | Switches, choices, ranges                           |

## A new module

Add it to the list of files of the release ([build](../../../docs/development/build.md)), write its `.d.ts`
when other modules use it, and a test in `test/`.
