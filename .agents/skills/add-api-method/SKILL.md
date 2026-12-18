---
name: add-api-method
description: Add or change a server, Service Worker or peer API method of XXII.chat. Use when a task touches application/api, a worker unit or a call between browsers.
---

# Add or change an API method

1. Choose the surface in [the API specification](../../../specs/api/README.md):
   server, worker or peer. A worker unit hides the server unit of the same
   name.
2. Server: a thin file `application/api/<unit>/<method>.js`, the logic and its
   test in `application/domain`. Worker: the service and its `.d.ts`.
3. Server: give the method a rule in `METHODS` of
   `application/domain/admission.js`. The guard of the application refuses
   a method without one, also a service registered with
   `application.register`.
4. Check access in the domain method with `domain.auth`: the API modules are
   public. Check it again after an `await` that precedes a write.
5. Return documented error codes, see
   [errors](../../../specs/api/errors.md).
6. Update the page of that surface in `specs/api/` in the same task.
7. Run `npm test` and the suite of the area with the `run-tests` skill.

Stop and ask before a change of authorization or of a wire format.
