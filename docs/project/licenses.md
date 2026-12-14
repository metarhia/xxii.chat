# Licenses

XXII.chat is under the MIT License, © Metarhia contributors. Text: `LICENSE` in the
repository root.

You may use, change and sell it. Keep the copyright and license text in
copies. There is no warranty. People's messages and recordings belong to the
people, not to this license.

## What runs on a node

| Package             | Version | License | Comes from      |
| ------------------- | ------- | ------- | --------------- |
| `impress`           | 3.1.2   | MIT     | Git, pinned     |
| `metacom`           | 3.2.6   | MIT     | Git, pinned     |
| `globalstorage`     | 1.0.0   | MIT     | Git, pinned     |
| `metaice`           | 0.0.1   | MIT     | Git, pinned     |
| `metautil`          | 5.5.2   | MIT     | npm             |
| `metaschema`        | 2.2.2   | MIT     | npm             |
| `metavm`            | 1.4.5   | MIT     | npm             |
| `metawatch`         | 1.2.5   | MIT     | npm             |
| `metalog`           | 3.1.18  | MIT     | npm             |
| `metaconfiguration` | 3.0.3   | MIT     | npm             |
| `concolor`          | 1.1.4   | MIT     | npm             |
| `js-yaml`           | 5.5.0   | MIT     | npm, by Impress |
| `argparse`          | 3.0.4   | PSF-2.0 | npm, by js-yaml |

PSF-2.0 (Python Software Foundation License) is permissive and compatible with
MIT: keep its text with the package.

## What the browser gets

Our modules and three generated bundles: `globalstorage.js`, `metacom.js`,
`metautil.js`, all MIT. No fonts, pictures or scripts of others are in the
repository; the page loads Fira Code (SIL Open Font License) from Google Fonts. The logo
`metarhia.svg` and `metarhia.png` belong to Metarhia; a node under another name
should use its own logo.

## Development only

ESLint, Prettier, TypeScript (Apache-2.0), type packages and their
dependencies. They are not shipped. List all with their licenses:

```sh
node -p "Object.entries(require('./package-lock.json').packages)
  .map(([name, item]) => [item.license, name].join('  ')).sort().join('\n')"
```

## Media formats

Recording and export use the codecs of the browser and operating system.
XXII.chat ships no encoder. H.264 and AAC may need patent licenses for some
commercial uses; VP8, VP9, AV1 and Opus are published as royalty-free.

## New dependencies

Need the architect's approval. Accepted without discussion of the license: MIT,
BSD, ISC, Apache-2.0 and PSF-2.0. Copyleft licenses are not accepted in code
that is shipped.
