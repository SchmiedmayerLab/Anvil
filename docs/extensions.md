# Extending the editor

`anvil-core` owns the FHIR R4 document model, editing UI, and built-in validation. `anvil` imports that package and supplies an array of `EditorPlugin` objects. No application-specific URL or control belongs in the core package. The initial application opts into the standard R4 control choices; custom additions can be implemented later without forking the editor.

Plugins contribute any combination of:

- `itemControls`: named `(system, code)` choices for the standard `questionnaire-itemControl` extension, optionally restricted to particular item types.
- `itemPanels`: React components receiving the selected item, its numeric path, the entire questionnaire, and an item patch callback. An optional `supports(item)` predicate controls visibility.
- `questionnairePanels`: React components receiving the questionnaire and a questionnaire patch callback.
- `validate(questionnaire)`: synchronous local rules returning `ValidationIssue[]`, displayed with the built-in checks.

The editor does not fetch extension definitions or send documents to a server. Plugin components and validators execute in the host browser, so plugin authors should keep them pure where possible and avoid adding network dependencies when offline operation is required.

## Register a plugin

The URLs and control below are illustrative placeholders. They are not application requirements or published FHIR definitions.

```tsx
import { useState } from 'react';
import {
  createQuestionnaire,
  getExtension,
  QuestionnaireEditor,
  removeExtension,
  setExtension,
  STANDARD_ITEM_CONTROLS,
  type EditorPlugin,
  type ItemEditorContext,
} from 'anvil-core';
import 'anvil-core/styles.css';

const exampleUrl = 'https://example.org/fhir/StructureDefinition/editor-note';

function NotePanel({ item, onChange }: ItemEditorContext) {
  const note = getExtension(item, exampleUrl)?.valueString ?? '';
  return (
    <label>
      Editorial note
      <input
        value={note}
        onChange={(event) => {
          const text = event.target.value;
          const updated = text
            ? setExtension(item, { url: exampleUrl, valueString: text })
            : removeExtension(item, exampleUrl);
          onChange({ extension: updated.extension });
        }}
      />
    </label>
  );
}

const plugins: EditorPlugin[] = [
  { id: 'standard-controls', itemControls: STANDARD_ITEM_CONTROLS },
  {
    id: 'example-editor',
    itemControls: [
      {
        system: 'https://example.org/fhir/CodeSystem/item-controls',
        code: 'example-scale',
        label: 'Example scale',
        itemTypes: ['integer'],
      },
    ],
    itemPanels: [
      {
        id: 'example-editor.note',
        title: 'Editorial note',
        component: NotePanel,
        supports: (item) => item.type !== 'display',
      },
    ],
    validate: (questionnaire) =>
      questionnaire.title
        ? []
        : [
            {
              severity: 'warning',
              code: 'example-title',
              path: 'Questionnaire.title',
              message: 'This example editorial policy recommends a title.',
            },
          ],
  },
];

export function ExampleEditor() {
  const [questionnaire, setQuestionnaire] = useState(createQuestionnaire);
  return (
    <QuestionnaireEditor
      value={questionnaire}
      onChange={setQuestionnaire}
      plugins={plugins}
      applicationName="Example editor"
    />
  );
}
```

Registering a control makes it available for authoring and serializes its FHIR coding. It does not implement a QuestionnaireResponse renderer. Downstream renderers decide which controls they support. See the [R4 item-control extension](https://hl7.org/fhir/R4/extension-questionnaire-itemcontrol.html) and [R4 control code system](https://hl7.org/fhir/R4/codesystem-questionnaire-item-control.html).

## Editing and preservation

Pass only the changed properties to `onChange`. An explicit `undefined` removes an optional property. Avoid rebuilding an item from known fields: imported documents can contain additional FHIR fields and extensions that the baseline UI does not edit.

`getExtension(element, url)` returns the first occurrence. `setExtension(element, extension)` returns a new element and replaces all occurrences of that URL with the supplied singleton extension, preserving its original position. `removeExtension(element, url)` removes all occurrences of that URL and omits an emptied extension array. These helpers do not mutate inputs. For a repeatable extension, edit its array entries explicitly instead of using the singleton setter.

`getItemControl(item)` reads the first coding in the item-control extension. `setItemControl(item, coding)` produces an item patch, replacing that primary coding and retaining other extensions, extension metadata, concept metadata, and additional codings. The plugin author is responsible for keeping retained alternate codings and concept text semantically consistent when changing a control. Passing no coding removes the entire item-control extension. An explicit control replacement also removes invalid competing `value[x]` or nested `extension` fields on that extension.

Do not mutate objects received through plugin props. Item paths identify the current location in the nested array; reordering or deleting an item changes paths. Do not retain a path as a permanent item identifier.

## Registration and validation behavior

`createExtensionRegistry` checks IDs and flattens contributions in plugin order. Duplicate plugin IDs, duplicate item-panel IDs, duplicate questionnaire-panel IDs, and duplicate `(system, code)` controls are rejected. Panel IDs are unique within their own category. Use a package prefix for panel IDs when combining independently developed plugins. Standard controls are explicitly opt-in through `STANDARD_ITEM_CONTROLS`.

Return errors for violations that must be corrected and warnings for recommendations. Include a FHIR property path such as `Questionnaire.item[0].text`; include `itemPath: [0]` when an issue should point to an item in the editor. Use a distinct rule `code` so consumers can identify a rule without parsing its message. A validator must return an array and should handle unfinished editor values without throwing. Validators should inspect the document without modifying it.

Plugins can add local validation for their extensions, but registering an extension URL does not automatically validate its StructureDefinition, terminology binding, or profile constraints. Those checks need an explicit validator implementation.
