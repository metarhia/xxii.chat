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
   code of the error. A refusal of the node has a code such as
   `admission/rate` and an English message: choose a key by the code, as
   `access.js` does, and never show the message. Put several names or
   notes in a row with `formatList`.
5. Never put `you` into a sentence as a value. A sentence about the
   reader has its own key: `.byYou` when the reader acts, `.toYou` when
   somebody acts on the reader, see `chat.groups.added.member`.
6. If the sentence contains an element, keep the sentence in one key
   and build it with `sentence` from `locale-view.js`. Never pass a
   translated text through `innerHTML`.
7. Pairing codes, Person IDs, hashes, versions and shortcuts stay in
   ASCII with `translate="no"`.
8. Add the translation under the same key to every `locale-<tag>.js`.
   The catalogue test fails on a missing key, a wrong placeholder or a
   wrong set of plural forms.
9. Run `npm test` and `node --test test/locale-logic.js`.

The Service Worker cannot call `import()`, so it does not load the
catalogues. A text the worker builds itself, such as a notification of
a locked device, is also copied to `worker-texts.js` for every
language. Prefer to send a code from the worker and choose the text in
the tab. The start, watch and 404 pages show their texts before the
catalogue is loaded, so `startup-texts.js` holds a copy of them too.
The catalogue test compares both copies with the catalogues.

See the Appearance page in `settings-appearance.js` for the first
converted screen.

## Add a language

1. Add the tag to `LANGUAGES` in `locale.js`. Settings, Appearance
   lists the languages from there, each under its own name.
2. Write `application/static/locale-<tag>.js` with every key of
   `locale-en.js`. The file is a top-level ES module, so the release
   picks it up. A tab loads it with `import()` at start.
3. Copy its texts to `worker-texts.js` and to `startup-texts.js`.
4. Check `Intl` for that tag in the test browser. If a formatter has no
   data, add a fallback in `FORMAT_FALLBACK`.
5. A right-to-left language also goes to `RTL` in `locale.js` and to
   the pattern in `theme.js`. Layout uses logical CSS properties. See
   [languages](../../specs/features/ui/languages.md).

A missing text falls back to English. Do not ship a catalogue with a
gap.
