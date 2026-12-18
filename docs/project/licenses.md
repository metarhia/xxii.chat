# Licenses

XXII.chat is under the MIT License, © Metarhia contributors. Text: `LICENSE` in the
repository root.

You may use, change and sell it. Keep the copyright and license text in
copies. There is no warranty. People's messages and recordings belong to the
people, not to this license.

## Runtime packages in the lockfile

| Package             | Version | License | Comes from                     |
| ------------------- | ------- | ------- | ------------------------------ |
| `impress`           | 3.1.2   | MIT     | Git, pinned                    |
| `metacom`           | 3.2.6   | MIT     | Git, pinned                    |
| `globalstorage`     | 1.0.0   | MIT     | Git, pinned                    |
| `metaice`           | 0.0.1   | MIT     | Git, pinned                    |
| `metautil`          | 5.5.2   | MIT     | npm                            |
| `metaschema`        | 2.2.2   | MIT     | Git, pinned                    |
| `metavm`            | 1.4.5   | MIT     | npm                            |
| `metawatch`         | 2.0.0   | MIT     | npm                            |
| `metalog`           | 3.1.18  | MIT     | npm                            |
| `metaconfiguration` | 3.0.3   | MIT     | npm                            |
| `concolor`          | 1.1.4   | MIT     | npm                            |
| `metaskills`        | 1.0.6   | MIT     | npm, by Metaschema             |
| `js-yaml`           | 5.6.1   | MIT     | npm, by Impress and Metaschema |
| `argparse`          | 3.0.5   | PSF-2.0 | npm, by js-yaml                |

PSF-2.0 (Python Software Foundation License) is permissive and compatible with
MIT: keep its text with the package.

## What the browser gets

Our modules and three generated bundles: `globalstorage.js`, `metacom.js`,
`metautil.js`, all MIT. The chat shell links to Fira Code (SIL Open Font
License) from Google Fonts. The logos `metarhia.svg` and `metarhia.png`
belong to Metarhia. A node under another name should use its own logo.

## Development only

ESLint, Prettier, TypeScript (Apache-2.0), type packages and their
dependencies. They are not shipped. List all with their licenses:

```sh
node -p "Object.entries(require('./package-lock.json').packages)
  .map(([name, item]) => [item.license, name].join('  ')).sort().join('\n')"
```

## Media formats

Recording and export use the codecs of the browser and operating system.

## New dependencies

New dependencies require the architect's approval. See the
[decision rules](../../specs/adr/README.md).
