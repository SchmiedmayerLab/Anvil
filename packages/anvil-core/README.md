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

const questionnaire = result.questionnaires[0];
if (questionnaire === undefined) throw new Error("No questionnaire found.");

const store = createEditorStore(questionnaire);
store.updateRoot((root) => {
  root.title = "Daily check-in";
});
store.undo();

const issues = validateQuestionnaire(store.questionnaire());
const exported = serializeQuestionnaire(store.questionnaire());
```

## Questionnaire Types

Anvil's R4 Questionnaire types are based on the R4B schemas from [`@schmiedmayerlab/grove-fhir`](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/fhir).
Each type also admits members it does not name, because imported resources can carry elements of later FHIR versions, and the editor keeps them through a round trip.

## Store

`createEditorStore(questionnaire)` returns the store that holds one questionnaire while it is edited.
Its state has the document, the selection, the edited language and the undo history.
`revision` identifies the document's content.
Every change gets a new revision, and undo restores the earlier one.
A host can therefore compute findings for one revision and show them exactly while it is current.
`session` increases with every `load`, so views can reset their own state.

| Method                                       | Purpose                                                           |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `update`, `updateItem`, `updateRoot`         | Change the document with an immer recipe                          |
| `select`, `selectPath`                       | Select an item by uid or by index path, such as `[0, 2]`          |
| `setLanguage`, `addLanguage`                 | Choose the edited language                                        |
| `load(input, { label, resetHistory })`       | Replace the document, as an undoable step or with a fresh history |
| `undo(steps)`, `redo(steps)`, `getHistory()` | Move through the history                                          |
| `questionnaire()`                            | The current document as a FHIR Questionnaire                      |
| `subscribe(listener)`                        | Listen to every state change                                      |

Hosts can subscribe to store changes to implement persistence.

## Validation

`validateQuestionnaire(input, { validators })` checks structure (element names, cardinality, primitive formats), the Questionnaire invariants, contained resources and value sets, conditions and answer types, and common authoring mistakes.
Each `ValidationIssue` has a `severity`, a stable `code`, a `message`, a FHIRPath-style `path` and, for item issues, the item's `itemPath` and `linkId`.

## Plugins

`Plugin<V>` describes what a plugin contributes: inspector sections and fields, item templates, item controls, extension labels, validators and preview renderers.
`V` sets the component types of a UI layer.
`@schmiedmayerlab/anvil-react` supplies React component types.
`createRegistry(plugins)` merges plugins in order, and a later entry with the same id replaces an earlier one.
The data and validators of the common FHIR and SDC extensions (`STANDARD_EXTENSIONS`, `STANDARD_ITEM_CONTROLS`, `validateStandardExtensions`, the unit helpers and `validateUnits`) are part of this package.

## License

This project is licensed under the MIT License.
See [LICENSE](LICENSE) for more information.
