# Anvil

A browser-only FHIR R4 (4.0.1) Questionnaire editor.

- `packages/anvil-core`: reusable React editor, immutable FHIR model operations, validation, and extension API.
- `packages/anvil`: the application shell, depending on `anvil-core`. Application-specific extensions belong here.

Requires Node.js 22.12 or newer. Run `npm ci`, then `npm run dev`.

`npm run check` runs type checking, tests, and the production build.

The application builds to `packages/anvil/dist` and needs only static file hosting. No backend is required.
