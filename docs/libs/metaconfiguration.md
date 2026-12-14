# Metaconfiguration

Loads a folder of configuration files into one object.

Full text:
[reference/metaconfiguration/README.md](reference/metaconfiguration/README.md),
types: [config.d.ts](reference/metaconfiguration/config.d.ts).

## Role here

Impress reads `application/config` with it. The result is the global
`config`: `config/call.js` is `config.call`. A file `log.test.js` is read over
`log.js` when `MODE=test`.

## Rules

- A file is an expression that gives an object. It can read `process.env`.
- Use names that are valid in JavaScript, or brackets:
  `config['node-peer']`.
- Configuration is read at start. Restart after a change.
- New settings also go into [docs/operations/configuration.md](../operations/configuration.md).
