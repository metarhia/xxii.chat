# Metaschema

Descriptions of data structures with checks, defaults and types.

Full text: [reference/metaschema/README.md](reference/metaschema/README.md),
types: [metaschema.d.ts](reference/metaschema/metaschema.d.ts).

## Role here

Impress uses it for its own configuration (a wrong `config/server.js` stops
the start with a list of fields) and for API contracts with `parameters` and
`returns`. XXII.chat does not declare such contracts; its domain code checks
arguments itself, because a refusal needs a code and a limit.

Records are **not** described with Metaschema: GlobalStorage has its own
schema format, used in `application/static/storage-schema.js`. The folder
`application/schemas` holds only the name of the database and the custom
types that Impress loads.

## Syntax in one look

```js
({
  chat: 'Chat',
  content: 'string',
  edited: '?datetime',
  pinned: { type: 'boolean', default: false },
  attachments: { many: 'File' },
});
```

`'?type'` is optional, `{ array: 'number' }` a list,
`{ object: { string: 'number' } }` a dictionary, `{ many: 'Entity' }` a
relation. Check a value with `Schema.from(definition).check(value)`, which
returns `{ valid, errors }`.

## Versions

2.2.2 lists Node.js 18 and 20 to 24 in `engines`; XXII.chat runs it on 25 in CI
too. With strict engine checks of npm the install on 25 can fail.
