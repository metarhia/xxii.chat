# Add a text, add a language

Screen texts live in catalogues, not in the modules. English is
`application/static/locale-en.js`. The tab reads them with `t` from
`locale.js`. The worker can load `locale.js`: it uses no DOM.

## Add a text

1. Choose a key by area: `settings.appearance.theme.note`. One key is
   one whole sentence. Do not reuse a key for two contexts.
2. Put the English sentence in `locale-en.js`. Write sentence case.
   Capitals of a heading come from CSS `text-transform`.
3. A value inside the sentence is a placeholder `{name}`. A text with a
   number is an object of plural forms (`one`, `few`, `many`, `other`,
   and `zero` or `two` where the language needs them).
4. In the module call `t(key)` or `t(key, { name, count })`. Put a
   static label in the markup with `data-t`, `data-t-aria`,
   `data-t-title` or `data-t-placeholder`, then call `fill` from
   `locale-view.js`. `t` wraps each inserted value in invisible bidi
   isolates. For a text that is stored, sent, copied or used as a file
   name call `plain(key, params)`, which leaves them out. For an error
   the user will see, throw `textError(key, params)` from
   `coded-error.js` and show it with `shownError(error)`: the key is the
   code of the error.
5. If the sentence contains an element, keep the sentence in one key
   and build it with `sentence` from `locale-view.js`. Never pass a
   translated text through `innerHTML`.
6. Pairing codes, Person IDs, hashes, versions and shortcuts stay in
   ASCII with `translate="no"`.
7. Run `npm test` and `node --test test/locale-logic.js`.

See the Appearance page in `settings-appearance.js` for the first
converted screen.

## Add a language

1. Add the tag to `LANGUAGES` in `locale.js`.
2. Write `application/static/locale-<tag>.js` with every key of
   `locale-en.js`. The file is a top-level ES module, so the release
   picks it up.
3. Load it with `loadLanguage` in a tab. The Service Worker cannot call
   `import()`: its own texts stay in a module imported statically.
4. Check `Intl` for that tag in the test browser. If a formatter has no
   data, add a fallback in `FORMAT_FALLBACK`.
5. Right-to-left languages also need `dir` on the page. Layout uses
   logical CSS properties. See
   [languages](../../specs/features/ui/languages.md).

A missing text falls back to English. Do not ship a catalogue with a
gap.
