# 012. Interface

## Decision

- The interface is made of native custom elements in the light DOM, ES modules and plain CSS. The browser gets the files
  of the repository, without a build step for the application.
- Elements show state and report what the person does. Controllers hold sessions, storage and calls.
- Surfaces are separated by background colour, not by lines of 1 px.
- Types are in `.d.ts` files beside the modules.

Details: [interface](../features/ui/README.md).

## Why

The application has to work for years without following the versions of a framework. What runs in the browser is what
is in the repository, so it can be read and checked.

## Consequences

- Each new file is added to the list of the release.
- Global styles reach every element, so names of classes have to be chosen with care.
