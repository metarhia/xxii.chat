# Layout and design

Code: `chat-shell.html`, `default.css`, `overlays.js`, `theme.js`.

## Zones

| Screen     | Left         | Centre  | Right                                 |
| ---------- | ------------ | ------- | ------------------------------------- |
| Chat       | sidebar      | chat    | pins, members or capture, when opened |
| Settings   | section list | section |                                       |
| Recordings | sidebar      | library | capture, when opened                  |
| Pre-join   | sidebar      | chat    | pre-join                              |
| Call       | sidebar      | stage   | Chat, People, Record, Studio          |

- A right panel replaces the one that is open. There is never a fourth column.
- Each zone ends in a bar of the same height, `--bar-height`: the profile row, the composer or
  the call controls, and the tools of the right panel. Each has its own background. The composer
  grows upwards, the others keep their height.
- The profile row shows avatar, nick and connection. Its buttons open recordings and settings.

## Design rules

- Elements are told apart by background. Lines of 1 px are not used, and buttons always have a
  background.
- Colours, sizes and radii are custom properties in `default.css`, with one set for the dark
  theme on `:root` and one for `:root[data-theme='light']`.
- Text has a contrast of at least 4.5:1, main text in the light theme 7:1.
- Labels of buttons are in lower case. Icons are inline SVG from `icons.js`.
- The font is Fira Code from Google Fonts. Without it a monospace font of the
  system is used.
- `prefers-reduced-motion` turns animations off.

## Phone

- One zone at a time; panels and menus are sheets from the bottom.
- Back closes the top layer: menu, viewer, selection, panel, post, screen. It never leaves a call.
  Each layer is an entry in the browser history.
- Touch targets have at least 44 px. The layout respects safe areas and the keyboard on the screen.

## Addresses

| Address                    | Opens                                   |
| -------------------------- | --------------------------------------- |
| `/?chat=<id>&message=<id>` | A message; `&at=<seconds>` in its video |
| `/?settings=<section>`     | A section of the settings               |
| `/?call=<id>&t=<token>`    | The pre-join of a call                  |
| `/#pair=<invitation>`      | Linking of a device                     |
| `/watch.html`              | A shared video                          |

The application replaces the address after it has used it.

## Keys

The lists are data: `chat-keys.js` for the chat, `call-keys.js` for calls
([calls/view.md](../calls/view.md#controls)). Settings > Keyboard shortcuts shows both, with `⌘`
instead of `Ctrl` on a Mac.
