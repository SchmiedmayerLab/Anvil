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

The package is ESM only and needs Node.js 24.15 or later or a current browser.

## Usage

```ts
import {
  createEditorStore,
  parseQuestionnaireJson,
  validateQuestionnaire,
} from "@schmiedmayerlab/anvil-core";

const result = parseQuestionnaireJson(text);
if (!result.ok) throw new Error(result.error);

const source = result.texts[0];
if (source === undefined) throw new Error("No questionnaire found.");

const store = createEditorStore(source);
store.updateRoot((root) => {
  root.title = "Daily check-in";
});
store.undo();

const issues = validateQuestionnaire(store.questionnaire());
const exported = store.text();
```

## Questionnaire Types

Anvil's R4 Questionnaire types are based on the R4 schemas from [`@schmiedmayerlab/grove-fhir`](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/fhir).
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
`revision` identifies the document's content.
Every change gets a new revision, and undo restores the earlier one.
A host can therefore compute findings for one revision and show them exactly while it is current.
`session` increases with every `load`, so views can reset their own state.
`history` changes with every change, undo, redo and load of the store and never returns to an earlier value, so a view of the undo or redo steps is current exactly while it matches.
A view passes it to `undo` or `redo`, which then apply the steps only to the history they were shown for.
Store update recipes insert JSON data properties.
An update that introduces an accessor throws before recording the change.

| Method                                                                 | Purpose                                                           |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `update`, `updateItem`, `updateRoot`                                   | Change the document with an immer recipe                          |
| `select`, `selectPath`                                                 | Select an item by uid or by index path, such as `[0, 2]`          |
| `setLanguage`, `addLanguage`                                           | Choose the edited language                                        |
| `removeLanguage`                                                       | Remove every translation into a language                          |
| `load(input, { label, resetHistory })`                                 | Replace the document, as an undoable step or with a fresh history |
| `undo(steps, { history })`, `redo(steps, { history })`, `getHistory()` | Move through the history, only for the history version given      |
| `questionnaire()`                                                      | The current document as a FHIR Questionnaire                      |
| `subscribe(listener)`                                                  | Listen to every state change                                      |

Hosts can subscribe to store changes to implement persistence.

## Translations

The texts a participant sees, and so the texts that need a translation, come from the [Grove FHIR Questionnaire guide](https://github.com/SchmiedmayerLab/grove-fhir/blob/main/questionnaire/input/pagecontent/instruments.md) through `@schmiedmayerlab/grove-fhir/questionnaire-translation`.
Anvil keeps no list of its own and passes the guide's shared test cases.

```ts
import {
  documentLanguages,
  documentTexts,
  isTranslated,
  setTranslation,
} from "@schmiedmayerlab/anvil-core";

const document = store.getState().document;
documentLanguages(document); // ["en", "de"]
const missing = documentTexts(document).filter(
  (text) => !isTranslated(text, "de"),
);

store.update((draft) => {
  setTranslation(draft, missing[0].path, "de", "Wie geht es Ihnen?");
});
store.removeLanguage("fr");
```

`documentTexts` returns each text with its FHIRPath, its source text, its translations, its item and a `key` that names items by linkId, so the same text can be found in another version of the questionnaire; an item without a linkId, or with one that other items share, is named by its position, such as `#0`.
A text whose JSON element, such as `_text`, does not hold its extensions and the parts of its translations as lists of objects, with each language as a string `valueCode` and each content as a string `valueString` or `valueMarkdown`, is not `editable`: the element stays as it is, `setTranslation` throws, and validation reports `anvil.translation.element` until it is repaired.
Language tags compare without regard to case.
`setTranslation` with empty content keeps the string's other extensions and the source text of everything else.
`store.removeLanguage` removes every translation into a language as one undoable step, also on strings a participant does not see, and `hasTranslations` tells whether there is one to remove; `keepsTranslations` tells whether some sit in JSON elements of a wrong type, which removal leaves as they are.
`setTranslation` changes or, with empty content, removes the first translation into a language, which readers take, and keeps later ones.
`compareDocuments(baseline, edited)` lists the changes from a saved version: changed source texts and translations, and added, removed, moved and reordered items, changed item elements and questionnaire details.
It names items as text keys do, by linkId or by position.
It names answer options by system and code or by their string, and value set concepts by their code among the includes of their system, so a reorder changes no text; a string answer option is also its answer, so changing one also changes `answerOption`.
`compareDocuments(baseline, edited, { baseline, edited })` with the JSON texts of both versions compares numbers by the decimal value they are written with, such as `80.00000000000000001`.

## Preview Enablement

`previewEnablement(items, answers, root, source)` returns `enabled`, `disabled`, or `notEvaluated` for each item UID.
`computeEnabled` returns the UIDs of the enabled items.
Both functions accept a flat answer list per linkId for callers that do not model occurrences, and the questionnaire root and its JSON text as optional arguments.
`initialAnswerMap(items, root)` returns the answers Preview starts with.
Without the root, a condition on an answer that a contained value set completes is not evaluated.
`previewOccurrences(items, input)` uses answer lists and group instances supplied by the caller, `input.root` for the questionnaire root, and `input.source` for its JSON text.
With the text, conditions compare with the exact digits of their decimals, such as `80.00000000000000001`; without it, at JavaScript precision.
For the answers of a stored QuestionnaireResponse, set `input.recorded`: a condition then reads the answer to a calculated question from the response, while Preview leaves it unevaluated because the form replaces such an answer.
Stored answers keep their unit and their precision, and a quantity without a number counts as an answer; the rules below describe the answers of the form.
It returns the item tree in display order with questionnaire definition paths, instance indexes, and the source occurrence of each evaluated condition.
Preview reads the nearest ancestor, preceding occurrence, or following occurrence, in that order.
The following axis excludes descendants.
Use `isValidPreviewTemporalValue` to check date, dateTime and time input, and `isValidPreviewIntegerValue` to check integer input, against the same validation used by Preview comparisons.
Use `previewOccurrences` to evaluate conditions that require instance-specific answers, which the flat helpers leave unevaluated.

### Enablement Rules

Preview follows the comparison semantics of the [Grove FHIR Questionnaire guide](https://github.com/SchmiedmayerLab/grove-fhir) and Grove's rules for nested items, in dependency order.
Several conditions without an `enableBehavior` are not evaluated, because FHIR R4 requires one; the guide's validator and Grove read a missing one as `all`.
A question or group beneath a question is shown only once that question has an answer, also one without a value.
A `display` item beneath a question, such as help text or slider labels, annotates the question itself: it is shown whenever its question is shown and its own conditions hold, also before the question is answered.
A disabled question contributes no answers to a condition.
A condition on a question whose enablement is unknown decides only where the question's answers make no difference to its outcome.
A condition compares with the answer types of its question: the types of the options for `choice` and `open-choice`, Coding for a value set or a question without options, also string for `open-choice`, integer and decimal together for numbers, and the question's own type otherwise.
Any other condition, such as a string condition on a `choice` question with coded options, has no outcome.
`allowedEnableWhenAnswerTypes` returns these types; validation reports any other condition as `anvil.enableWhen.answer-type`, and the condition editor offers only these types.
In an `open-choice` question, free text is not equal to a code, and a code is not equal to free text.
Integers and decimals compare by their exact values; an answer has the precision of a JavaScript number.
A condition on a question with a `calculatedExpression`, or on an unanswered one with an `initialExpression`, is unknown, and so is a question beneath it, because Preview does not evaluate the expression that answers it.
Preview starts with the answers Grove starts with: the initially selected options or the initial Codings of a choice question, and the first `initial` value of any other question.
An initial Quantity is recorded in the unit of its question, and one without a value is no answer.
An initial `dateTime` is read in the local time zone, in whole seconds.
Validation warns with `anvil.initial.not-used` about a starting value that Grove leaves out or uses only in part, and about an attachment, a Reference, or a Coding outside the options of its question, with which Grove cannot open the questionnaire. `omittedStartingValues` returns these starting values of an item with their paths and marks the ones that keep Grove from opening it as `refused`.
It warns with `anvil.valueSet.grove-options` about an answer value set from which Grove reads no options: Grove takes them from the first level of the expansion, each entry with a system and a code, and only when that level is empty from `compose`, where every include needs a system and listed codes.
A comparison whose precision leaves the order open, such as `2024` against `2024-05-01`, is unknown.
A fraction of a second keeps the precision it is written with, so the order of `12:00:00` and `12:00:00.0` is unknown.
A starting time and a selected time option of a `choice` or `open-choice` question lose the trailing zeros of their fraction; a typed time and an answer of a stored response keep them.
A leap second follows the second before it and precedes the next one.
A `dateTime` without a time compares with the calendar day the other value states in its own offset.
A Coding equals another when both have a code and their systems and codes are the same, character for character.
A Quantity with a `comparator` states a bound, not a value: a comparison with such an answer has no outcome, and a condition whose Quantity has one cannot be evaluated.
A Quantity answer without a value counts as no answer for a condition.
An item whose enablement depends on itself, through conditions with an outcome or through its enclosing items, cannot be evaluated.

### Preview Limits

Preview reports `notEvaluated` where the outcome is unknown.
It does not evaluate SDC `enableWhenExpression` gates, malformed conditions, and answers it cannot read.

### Operators

A condition with `exists` compares whether the question has an answer.
`=` holds when at least one answer equals the condition's answer.
`!=` holds when no answer equals it, as FHIR defines, so it also holds while the question has no answer or is disabled.
Every other operator is false while the question has no answer or is disabled.
Validation reports a `!=` condition as `anvil.enableWhen.not-equal-unanswered` (information) unless the item or an enclosing item requires that the question exists or has an `exists` false condition on it.
It skips a condition that refers to the item itself, to a duplicate linkId, or to a question in a dependency cycle, because those have their own findings.
An item requires an answer through a condition `exists` true when it is the item's only condition or `enableBehavior` is `all`.
A `url` question supports only `exists`, because its answers are `valueUri` and no `enableWhen.answer[x]` type compares with them.
Validation reports a comparison with a `url` question as `anvil.enableWhen.answer-type`.

### Quantity Units

Quantity units follow the guide, and answers record their unit as Grove records it.
A Quantity unit is coded when it has both a system and a code.
In an answer, a code without a system counts as unit text, and the unit text defaults to the code, as Grove exports it.
Coded units match when their system and code are equal, and units without a system match when their text is equal character for character, also when neither has text.
A coded unit never matches an uncoded one, and a unit with a system but no code matches nothing, so `=` is false and `!=` holds for such a pair.
`valuesEqual` and `quantityUnitsMatch` apply these rules, and `hasCodedQuantityUnit` tells whether a Quantity has both a system and a code.
A question's unit options are its `questionnaire-unitOption` codings and the `compose.include` concepts of the contained value set its `questionnaire-unitValueSet` names by id, such as `#units`, whose excludes and expansion do not count.
An answer is compared in the unit Grove records for it: the system of the first unit option with its unit code, or else the question's own unit from `questionnaire-unit` or from its only unit option, with that option's display as unit text.
A unit with a system but no code, such as a `questionnaire-unit` coding without a code, matches no unit.
A Preview answer keeps the chosen unit code also without a system, and its response exports only the unit text, or the code as unit text, as Grove records it.
`answerQuantityUnit` returns that unit, and `answerUnitIndex` finds the unit choice an answer uses, so options with the same code under different systems record the first one.
An answer to a question that declares no unit keeps the unit it states, as the guide evaluates conditions against the response.
A condition whose Quantity has a unit code without a system cannot be evaluated, and one with a system but no code equals no answer and orders none.
Ordered conditions match only answers in the same coded unit, and an ordered condition without a coded unit is false while the question has no answer and unevaluated otherwise.
With the standard validators, `std.unit.condition` warns about a condition whose Quantity has no coded unit while its question offers a unit with both a system and a code.
`std.unit.reference` warns about a contained unit value set named by its canonical URL, which offers no units, and `std.unit.expansion` about one with an expansion, whose entries are not offered while the translation view lists their displays.

Preview reads a contained unit value set only when the caller passes the questionnaire root.

### Response Items

`previewResponseItems(roots)` returns the FHIR R4 `QuestionnaireResponse.item` data for a partial preview using the Grove Questionnaire response nesting and answer types.
It uses the active answer indexes recorded by `previewOccurrences`, and any answer that fails wire validation is omitted with its follow-ups.
Enabled groups keep their positions, and each retained answer carries its own follow-ups.
The result omits item text and keeps only supported fields of Coding, Quantity, and Attachment answers.
Codings carry their code, and their system when present, without display fields.
Reference answers are omitted.
Attachments without `data` or `url` are omitted, which includes Preview file selections, because they record only the file's title, content type, and size.
The host sets the response metadata.

## Validation

`validateQuestionnaire(input, { validators })` checks structure (element names, cardinality, primitive formats), the Questionnaire invariants, contained resources and value sets, conditions and answer types, and common authoring mistakes.
Each `ValidationIssue` has a `severity`, a stable `code`, a `message`, a FHIRPath-style `path` and, for item issues, the item's `itemPath` and `linkId`.
`validateGroveQuestionnaire` is a validator for the static rules of the Grove Questionnaire profile, reported with the keys of the profile's invariants, such as `qg-reference-1`: errors, and a warning for a UCUM code with another display.
It leaves linkIds and `enableWhen` questions to the core rules.

A condition that never has an outcome is an error, as in the guide's `qg-enable-condition-1`:

| Code                                                    | Condition                                                            |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| `anvil.enableWhen.answer-type`, or `que-7` for `exists` | The answer type does not fit the question.                           |
| `anvil.enableWhen.answer-unordered`                     | An order operator compares a boolean, a string or a Coding.          |
| `anvil.enableWhen.answer-incomplete`                    | A Coding has no code, or a Quantity no value.                        |
| `anvil.enableWhen.unit-code-without-system`             | A Quantity has a unit code without a system.                         |
| `anvil.enableWhen.quantity-comparator`                  | A Quantity has a `comparator`.                                       |
| `anvil.enableWhen.answer-unreadable`                    | The answer is not a valid value, such as a date that does not exist. |

An answer type that does not fit only warns on a `reference` question and on a linkId that several items share; `que-2` reports the shared linkId as an error, and `validateGroveQuestionnaire` the `reference` question.
The document stays editable, and a host decides with `isValid(issues)` whether it can be published.

## Flow

`layoutFlow(document)` lays out a questionnaire's conditional flow for display.
Its `rows` list every item in document order, each followed by its `enableWhen` conditions and then its nested items, with a `depth` for indentation.
Each condition names the linkId it refers to, its operator and a readable answer, or `answerUnreadable` for an answer of a type or shape that enableWhen does not allow, and has a `status`: `ok`, `missing` when no item has the linkId, `not-a-question` for a group or display item, `self`, or `later` when the item comes after the condition's own item.
Each item row says how its conditions combine (`behavior`), which conditions refer to it (`dependents`), and whether any answers can enable it (`reachable`).
An item is unreachable when one of its conditions can never hold (or, with `any`, none can), for example because it refers to a missing question, to another unreachable item, to an item inside the item itself, or compares in a way that never matches.
Conditions that refer to each other in a cycle are not evaluated, also when initial answers satisfy them, and every item inside an unreachable group is unreachable too.
Conditions that can each hold but contradict each other, such as `q = 1` and `q = 2` with `all`, are not detected.
A condition's `evaluated` says whether it can be evaluated at all, and its `warnings` say when it can read another instance of a repeating item (`other-instance`), compares with a coding without a system or a quantity without a coded unit while its question offers coded units (`no-system`), or has no outcome for some answer its question can have, which Preview leaves open (`open`).
An item row has `warnings` too, for a linkId that is missing, blank or not unique, an unknown type, a coding without a system among its answer options, value set codes, units or starting answers, or an expression.
`rootExpression` is true when the questionnaire has an expression outside its items.
`complete` is false when any of these or a cycle leaves the graph open.
`edges` connect the row of each referenced item to the row of the condition, and `lane` assigns each edge a column so that edges sharing rows do not overlap.

```ts
const { rows, edges, lanes } = layoutFlow(store.getState().document);
```

## Plugins

`Plugin<V>` describes what a plugin contributes: inspector sections and fields, item templates, item controls, extension labels, validators and preview renderers.
`V` sets the component types of a UI layer.
`@schmiedmayerlab/anvil-react` supplies React component types.
`createRegistry(plugins)` merges plugins in order, and a later entry with the same id replaces an earlier one.
A plugin's `refusesItemType(type, root)` and `refusesValueType(type, root)` keep the editor from offering an item type, or a value type for answer options and initial values, to a questionnaire with that root data; `registry.offersItemType`, `registry.offersValueType` and `registry.itemTemplatesFor` apply them.
`COMMON_UCUM_UNITS` lists unit suggestions with a `label` for the suggestion list; a unit Coding made from a suggestion displays its UCUM code.
The data and validators of the common FHIR and SDC extensions (`STANDARD_EXTENSIONS`, `STANDARD_ITEM_CONTROLS`, `validateStandardExtensions`, the unit helpers and `validateUnits`) are part of this package.

## License

This project is licensed under the MIT License.
See [LICENSE](LICENSE) for more information.
