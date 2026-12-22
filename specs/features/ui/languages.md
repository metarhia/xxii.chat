# Languages

Code: `locale.js`, `locale-view.js`, `locale-en.js`, `locale-boot.js`,
`locale-worker.js`, `startup.js`, `startup-texts.js`.

English is the source language and the fallback. The visible language
is English until a catalogue for another language ships. Interface
modules read their texts from `locale-en.js`. The worker injects the
language into `xxii-appearance`. `theme.js` sets `lang` and `dir`
before the first paint. Arabic, Hebrew and Persian use `dir="rtl"`
and logical CSS properties. Matching, plural
forms, fallback and `Intl` formats cover: `en`, `ru`, `uk`, `be`, `pl`,
`cs`, `de`, `nl`, `fr`, `es`, `pt`, `it`, `el`, `tr`, `ar`, `he`, `fa`,
`hi`, `bn`, `zh-Hans`, `ja`, `ko`, `vi`, `id`, `ms`, `jv`. Arabic,
Hebrew and Persian are right to left.

`pt` is Brazilian Portuguese. `es` is neutral Latin American Spanish.
`ms` and `id` are separate catalogues. A reader of Traditional Chinese
gets the next language of the browser list, or English, never Simplified
Chinese. `iw` is Hebrew and `in` is Indonesian.

## Texts

A key names one whole sentence by area, for example
`settings.appearance.theme.note`. A placeholder is `{name}`. A text with
a number is an object keyed by the forms of `Intl.PluralRules`. A
catalogue holds data only.

`t(key, params)` returns the active text, or the English text when that
key is missing. A name or other value inserted into a sentence is
wrapped in a bidi isolate. `plain(key, params)` gives the same text
without isolates for a value that is stored, sent or copied, such as
the title of a saved recording.

A translated text never passes through `innerHTML`. Tab helpers fill
`data-t`, `data-t-aria`, `data-t-title` and `data-t-placeholder`, and
build a sentence that contains an element from nodes.

The source text is sentence case. Pairing codes, Person IDs, hashes,
versions and keyboard shortcuts stay in ASCII with `translate="no"`.

## Format

Dates, time, numbers, sizes, durations, lists and sorting follow the
interface language through cached `Intl` formatters. The calendar and
the digits are the defaults of `Intl` for that language: Persian for
`fa`, Bengali digits for `bn`.

The test browser has no date, number, list or display-name data for
`be` and `jv`. Those two languages format with `ru` and `id`. Plural
forms still follow `be` and `jv`.

## Not translated

`manifest.json`, `docs/`, `specs/`, server logs, and content written by
people.
