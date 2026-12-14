# Metavm

Runs JavaScript files as expressions in separated contexts of Node.js `vm`.

Full text: [reference/metavm/README.md](reference/metavm/README.md), types:
[metavm.d.ts](reference/metavm/metavm.d.ts).

## Role here

Impress loads every file of `application/api`, `domain`, `lib`, `db` and
`config` with it. XXII.chat does not call it.

## What follows for application code

- A file is an expression: `({ … })` or `async () => { … }`. It has no
  `import`, `require` or `module`.
- It sees only the globals that Impress gives.
- Objects made there belong to another realm: `value instanceof Object` or a
  comparison with `Object.prototype` of a normal module can be false. The shared
  module `canonical.js` refuses such objects, therefore pass strings and
  numbers into shared modules.
- The context protects against accidents, not against hostile code.
