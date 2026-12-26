# Languages

Code: `locale.js`, `locale-view.js`, `locale-<tag>.js`, `boot.js`,
`locale-boot.js`, `locale-worker.js`, `worker-texts.js`, `startup.js`,
`startup-texts.js`, `settings-appearance.js`.

Chat day labels follow the local calendar. “Yesterday” always means the
previous local date, including dates when clocks go forward or back.

English is the source language and the fallback. A person chooses a
language in Settings, Appearance. The default `system` follows
`navigator.languages`. The choice is the field `language` of
`xxii:settings`, with a copy in the installation key `xxii:language`
for screens before unlock. The copy follows the choice of the account
while its settings are readable. A change reloads the tab, postponed
while a call or a recording is active, a recording is being stored or
its chat cards are being sent. A choice that could not be saved is not
applied, and a choice of the language already shown reloads nothing.
Interface modules read their texts from the catalogue of the active
language. The worker injects the language into `xxii-appearance`.
`theme.js` sets `lang` and `dir` before the first paint. Arabic, Hebrew
and Persian use `dir="rtl"` and logical CSS properties. Matching, plural
forms, fallback and `Intl` formats cover:
`en`, `ru`, `uk`, `be`, `pl`, `cs`, `de`, `nl`, `fr`, `es`, `pt`, `it`,
`el`, `tr`, `ar`, `he`, `fa`, `hi`, `bn`, `zh-Hans`, `ja`, `ko`, `vi`,
`id`, `ms`, `jv`. Arabic, Hebrew and Persian are right to left.

`pt` is Brazilian Portuguese. `es` is neutral Latin American Spanish.
`ms` and `id` are separate catalogues. A reader of Traditional Chinese
gets the next language of the browser list, or English, never Simplified
Chinese. `iw` is Hebrew and `in` is Indonesian.

## Direction

In a right-to-left language sliders, the timelines of recordings and
voice notes, the call grid, the start progress bar, code and the picture
of a recording stay left to right. Message text takes the direction of
its own first strong character. Names, file names and values marked
`translate="no"` do the same and keep the alignment of their line. In
toolbars, tabs, rows of a menu and lists the left and right arrow keys
follow the reading direction. The swipe to reply stays a swipe to the
right.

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

A tab loads English and the catalogue of the active language. The
Service Worker loads English and `worker-texts.js`, which holds the few
texts the worker builds itself in every language. The start, watch and
404 pages read `startup-texts.js`.

A translated text never passes through `innerHTML`. Tab helpers fill
`data-t`, `data-t-aria`, `data-t-title` and `data-t-placeholder`, and
build a sentence that contains an element from nodes.

A sentence about the reader is a separate key, such as
`chat.groups.added.member.byYou` when the reader acts and
`chat.groups.added.member.toYou` when somebody acts on the reader. A
pronoun is never inserted as a value.

The source text is sentence case. Pairing codes, Person IDs, hashes,
versions and keyboard shortcuts stay in ASCII with `translate="no"`.

## Format

Dates, time, numbers, sizes and sorting follow the interface language
through cached `Intl` formatters. The calendar and the digits are the
defaults of `Intl` for that language: Persian for `fa`, Bengali digits
for `bn`. Names and notes in a row are divided by the comma of the
language, `list.separator`. Positions and lengths of media such as
`12:34` keep ASCII digits.

The test browser has no date, number, list or display-name data for
`be` and `jv`. Those two languages format with `ru` and `id`, and the
list of languages names them `беларуская` and `Jawa`. Plural forms still
follow `be` and `jv`.

## Not translated

`manifest.json`, `docs/`, `specs/`, server logs, and content written by
people.

The tab chooses the text of a refusal by its code. It translates conflict
decisions, language settings failures, recording errors and ICE states.
The conflict dialog uses a general failure message for unknown refusals.
Original browser errors in diagnostics and browser statistics may still
be in English. A recording made without a
chat is stored under the name `capture`. The interface translates that
name, the file name keeps it.
