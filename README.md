# Anvil

A browser-only editor for FHIR R4 (4.0.1) Questionnaires. Build nested questionnaires, edit their JSON, check authoring rules, and export FHIR JSON without a backend or an account.

## Run locally

Requires Node.js 26 or newer and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. The initial patient-intake questionnaire is an editable example; **New questionnaire** starts an empty draft. Edits save to localStorage in that browser. Export JSON to keep a portable copy. If storage is unavailable or a saved draft is unreadable, the app reports it and keeps editing available without overwriting the unreadable draft.

```sh
npm run typecheck
npm test
npm run build
# Or all three:
npm run check
```

`npm run preview` serves the production output locally after building.

## Packages

- **`anvil-core`** — reusable controlled React editor, FHIR model operations, JSON import/export, local validation, and the typed plugin API. Its library build includes JavaScript, TypeScript declarations, and CSS in `packages/anvil-core/dist`.
- **`anvil`** — application shell, browser persistence, example questionnaire, and extension registration. It depends on `anvil-core` and currently registers standard R4 item controls. Application-specific additions belong in `packages/anvil/src/plugins.ts`; no custom control vocabulary has been invented for this baseline.

Plugins can register item controls, item-property panels, questionnaire-property panels, and validation rules. See [the extension guide](docs/extensions.md) for a complete embedding example and preservation semantics.

## Editing

- Create and edit all concrete R4 Questionnaire item types, including nested groups and questions.
- Drag items in the outline or canvas to reorder them, move them into groups, or move them to the root. Blue insertion lines show before/after placement; the center of a group accepts nested items. Move buttons and the parent selector remain available for keyboard and touch use.
- Duplicate subtrees and delete items, with undo/redo for document changes including drag moves.
- Edit metadata, required/repeating/read-only flags, answer options and ValueSet references, conditional visibility, and item controls.
- Import a JSON file or paste JSON. Edit additional FHIR fields in the full JSON view and explicitly apply changes.
- Export the current resource as `.json`, including unfinished drafts with reported validation errors.
- Unknown fields, extensions, modifier extensions, and primitive metadata survive import/export and unrelated edits. Formatting and JSON property order are not a preservation guarantee.
- Validation issues link to the relevant item. Renaming a unique `linkId` updates local `enableWhen` references; duplicating a subtree gives its items new IDs and remaps internal references. Arbitrary strings in custom expressions are not rewritten.

The canvas shows an authoring layout, not a QuestionnaireResponse runner. It does not collect answers, evaluate conditional visibility, resolve remote resources, or simulate every registered rendering control.

## Validation scope

Validation runs synchronously in the browser with no external services. It checks supported primitive types and structure, publication status, item types, unique link IDs, R4 Questionnaire authoring constraints, answer/initial-value compatibility, local enable-condition references and cycles, and extension value-versus-child structure. Plugins can add rules. Semantically invalid questionnaires remain editable; import rejects malformed shapes that cannot safely be displayed.

These are authoring checks, **not a complete FHIR conformance validator**. They do not validate every resource/datatype property, implementation-guide profiles, terminology bindings, external ValueSets, or arbitrary FHIRPath expressions. Passing local checks does not establish profile conformance. Unknown fields remain preserved but are not certified as valid R4 fields. Modifier extensions require interpretation by the consuming application.

The implementation follows the [R4 Questionnaire definitions](https://hl7.org/fhir/R4/questionnaire-definitions.html), [FHIR JSON representation](https://hl7.org/fhir/R4/json.html), and [item-control extension](https://hl7.org/fhir/R4/extension-questionnaire-itemcontrol.html).

## Static deployment

The deployable application is **`packages/anvil/dist`**. Assets use relative paths, so the same build supports a GitHub Pages project subdirectory or an S3 website/CloudFront origin. There is no application server and no client-side route rewrite requirement. The host serves the initial HTML/JS/CSS; questionnaire operations subsequently run locally. There is no service worker or guaranteed offline reload cache.

[Deployment instructions](docs/deployment.md) cover the manual GitHub Pages workflow and S3 upload. CI runs type checking, tests, and the production build on pushes and pull requests. Creating a PR does not deploy the application.
