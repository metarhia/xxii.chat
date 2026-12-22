# 014. Interface languages

## Decision

- English is the source language and the fallback. The interface also
  ships in 25 other languages, three of them right to left.
- Texts live in one ES module per language, `locale-<tag>.js`. A tab
  loads English and the active language. Catalogues hold strings and
  plural objects only.
- The chosen language is the field `language` of the account settings,
  with a copy on the installation for screens before unlock. The default
  `system` follows the browser.
- Dates, numbers, sizes and sorting follow the interface language through
  `Intl`. A missing catalogue text falls back to English.

Details: [languages](../features/ui/languages.md).

## Why

The screens were written as English sentences inside the modules. A
catalogue keeps those sentences whole, so a translator can change word
order, and a missing key cannot ship unnoticed.

## Consequences

- A new text gets a key. A new language gets a catalogue with every key.
- The Service Worker cannot call `import()`. Its own few texts live in
  one module imported statically.
- Pairing codes, identifiers and shortcuts stay in ASCII in every
  language, so two devices show the same characters.
