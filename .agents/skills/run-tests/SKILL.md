---
name: run-tests
description: Choose and run the tests of XXII.chat for a change, and read a failure. Use after changing code, or when a test or a CI job fails.
---

# Run tests

1. `npm test` checks lint, format and types. It runs no tests.
2. Choose the suite in the table "Work loop" of
   [the agent guide](../../../docs/development/agents.md#work-loop).
3. Run the files of the area first: `node --test test/<name>.js`. Run a whole
   suite once, at the end, and never two suites together.
4. Write long output to a file outside the repository and read the failures.
5. A browser test failed: follow
   [the steps for failures](../../../docs/development/testing.md#when-a-browser-test-fails).
6. Report what you ran, what passed and what you did not run.

Stop only processes you started, by their id.
