# Metalog

Writes logs to files and the terminal.

Full text: [reference/metalog/README.md](reference/metalog/README.md), types:
[metalog.d.ts](reference/metalog/metalog.d.ts).

## Role here

Impress opens one log per thread: `log/<date>-W<thread>.log`. `console` in
application code writes there. `application/config/log.js` sets how long files
stay (100 days), how often they are written (3 s) and what goes to the
terminal; `log.debug.js` and `log.test.js` change it by `MODE`.

## Rules

- `console.error(error)` for a failure that an operator should see. A refusal
  with a code is not an error.
- Never log message texts, keys, tokens, invitations or whole request bodies.
- The last 3 seconds can be lost in a crash.
