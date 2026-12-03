<!--

This source file is part of the Anvil open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Anvil Core

Editing logic for [FHIR R4 Questionnaires](https://hl7.org/fhir/R4/questionnaire.html) without any UI.
It holds a questionnaire while it is edited, imports and exports it without losing elements it does not know, validates it, and keeps an undo history.
[`@schmiedmayerlab/anvil-react`](../anvil-react) builds the editor UI on it.

## Installation

```bash
npm install @schmiedmayerlab/anvil-core
```

The package is ESM only and needs Node.js 24 or a current browser.

## Usage

```ts
import {
  createEditorStore,
  parseQuestionnaireJson,
  serializeQuestionnaire,
  validateQuestionnaire,
} from "@schmiedmayerlab/anvil-core";

const result = parseQuestionnaireJson(text);
if (!result.ok) throw new Error(result.error);

const store = createEditorStore(result.questionnaires[0]);
store.updateRoot((root) => {
  root.title = "Daily check-in";
});
store.undo();

const issues = validateQuestionnaire(store.questionnaire());
const exported = serializeQuestionnaire(store.questionnaire());
```

## Questionnaire Types

`Questionnaire`, `QuestionnaireItem` and the other FHIR types come from the schemas of [`@schmiedmayerlab/grove-fhir`](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/fhir) (FHIR R4B, whose Questionnaire equals R4's).
Each type also admits members it does not name, because imported resources can carry elements of later FHIR versions, and the editor keeps them through a round trip.

Successful `parseQuestionnaireJson` results include the original resource text in `texts`, in the same order as `questionnaires`.
`parseJsonForObjectEdit` rejects numeric input that would round during object export.
`preservesDecimal` checks whether one numeric input can round-trip through JSON serialization.

## Store

`createEditorStore(questionnaire)` returns the store that holds one questionnaire while it is edited.
`createEditorStore(text)` and `store.load(text)` accept a single Questionnaire as JSON text.
`store.text()` returns the original text on load and preserves the source tokens of retained values through edits, undo and redo.
Containers changed by an edit can be reformatted.
Questionnaire items keep their source when moved or duplicated.
For nested FHIR objects such as extensions and answer options, move or edit the existing draft objects to retain their source.
Use `copyJsonValue(draftValue)` inside a store update to give a nested JSON object or array an independent copy with the same source tokens.
An assignment to a scalar field authors a fresh token, even when the assigned JavaScript value is equal to the imported value.
Fresh objects and arrays supply newly authored values, with source retained for any existing draft objects they contain.
A source-backed array retains an untouched prefix ending at its last noncanonical primitive token, such as a high-precision decimal or escaped string.
Appending and editing the suffix are supported.
Editing the protected prefix or replacing the array with freshly decoded values is rejected.
Edit the original JSON text and pass it to `store.load(text)` for these changes.
Source loading rejects duplicate JSON member names.
`store.itemText(uid)` returns the JSON text of an item and its descendants.
`sourceBacked` in the store state identifies revisions loaded from text.
Documents created from objects use the regular FHIR serializer when exported.
`store.questionnaire()` returns the current document as a JavaScript object, with numbers represented at JavaScript precision.
Use `store.text()` to save or export the exact JSON.
Its state has the document, the selection, the edited language and the undo history.
`revision` identifies the document's content: every change gets a new revision, and an undo returns to the earlier one.
A host can therefore compute findings for one revision and show them exactly while it is current.
`session` increases with every `load`, so views can reset their own state.
Store update recipes insert JSON data properties.
An update that introduces an accessor throws before recording the change.

| Method                                       | Purpose                                                           |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `update`, `updateItem`, `updateRoot`         | Change the document with an immer recipe                          |
| `select`, `selectPath`                       | Select an item by uid or by index path, such as `[0, 2]`          |
| `setLanguage`, `addLanguage`                 | Choose the edited language                                        |
| `load(input, { label, resetHistory })`       | Replace the document, as an undoable step or with a fresh history |
| `undo(steps)`, `redo(steps)`, `getHistory()` | Move through the history                                          |
| `questionnaire()`                            | The current document as a FHIR Questionnaire                      |
| `subscribe(listener)`                        | Listen to every state change                                      |

The store has no persistence; hosts subscribe to it and save where they want.

## Validation

`validateQuestionnaire(input, { validators })` checks structure (element names, cardinality, primitive formats), the Questionnaire invariants, contained resources and value sets, conditions and answer types, and common authoring mistakes.
Each `ValidationIssue` has a `severity`, a stable `code`, a `message`, a FHIRPath-style `path` and, for item issues, the item's `itemPath` and `linkId`.

## Plugins

`Plugin<V>` describes what a plugin contributes: inspector sections and fields, item templates, item controls, extension labels, validators and preview renderers.
`V` sets the component types of a UI layer, so the registry stays independent of any UI framework; `@schmiedmayerlab/anvil-react` sets them to React component types.
`createRegistry(plugins)` merges plugins in order, and a later entry with the same id replaces an earlier one.
The data and validators of the common FHIR and SDC extensions (`STANDARD_EXTENSIONS`, `STANDARD_ITEM_CONTROLS`, `validateStandardExtensions`, the unit helpers and `validateUnits`) are part of this package.

## License

This project is licensed under the MIT License.
See [LICENSE](LICENSE) for more information.
