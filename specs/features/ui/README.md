# Interface

| Page                           | Contents                                        |
| ------------------------------ | ----------------------------------------------- |
| [layout.md](layout.md)         | Zones, bars, design rules, themes, phone, keys  |
| [components.md](components.md) | Custom elements, controllers, menus, dialogs    |
| [settings.md](settings.md)     | Sections, fields with defaults, storage actions |
| [languages.md](languages.md)   | Interface languages, texts, `Intl` formats      |

The interface of a call has its own page: [calls/view.md](../calls/view.md). What users
see is described in the [README](../../../README.md#features).

## Decisions

| Topic      | Decision                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------ |
| Technology | Native custom elements, ES modules and plain CSS. No framework, no bundler, no shadow DOM                          |
| Zones      | At most three side by side: sidebar, centre, one right panel                                                       |
| Separation | By background colour. No 1 px borders                                                                              |
| Menus      | One `Menu` for the whole application. A control does one thing on a click; only microphone and camera have a caret |
| Settings   | A screen in the centre with its sections in the sidebar. A change applies at once, there is no save button         |
| Recordings | A screen of their own, apart from their defaults in Settings                                                       |
| Danger     | A dialog says what is lost and what stays                                                                          |
| Language   | Catalogues per language, English as source and fallback; see [languages](languages.md)                             |
