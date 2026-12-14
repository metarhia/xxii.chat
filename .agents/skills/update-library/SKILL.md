---
name: update-library
description: Update metacom, impress, globalstorage, metaice or metautil in XXII.chat, including the pinned commit and the generated browser bundles.
---

# Update a library

Follow [the steps in the build guide](../../../docs/development/build.md#update-a-library)
in their order. What goes wrong most often:

- The lockfile keeps the old commit: check the commit id in
  `package-lock.json`.
- The bundles in `application/static` are old: run `npm run static` and commit
  them with the lockfile. Never edit them.
- The copies of the library documents are old: refresh
  `docs/libs/reference/<library>` and the table in
  [the library index](../../../docs/libs/README.md).

A new dependency needs the approval of the architect.
