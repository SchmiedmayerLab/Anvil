<!--

This source file is part of the Anvil open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Anvil React

The editor for [FHIR R4 Questionnaires](https://hl7.org/fhir/R4/questionnaire.html) as a React component: an outline of the items, an inspector for every element, and a side panel with a live preview, the JSON and the validation issues.
It is built on [`@schmiedmayerlab/anvil-core`](../anvil-core), which holds the document, and leaves storage, import and export to the application that embeds it.

## Installation

```bash
npm install @schmiedmayerlab/anvil-core @schmiedmayerlab/anvil-react @schmiedmayerlab/grove-design-system@0.2.0-alpha.3
npm install --save-dev tailwindcss @tailwindcss/vite
```

The host application needs React 19, React DOM 19, the Grove design system with its peer dependency `@tanstack/react-query` 5, and Tailwind CSS 4.
The design system is a peer dependency, so the editor and the host share one copy.
For a TypeScript application, install the matching `@types/react` and `@types/react-dom` packages.

## Styles

The editor uses the components and theme of the [Grove design system](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/design-system), which are styled with Tailwind CSS utilities.
The host application generates these utilities with Tailwind CSS 4, the same way as for its own Grove components, so the editor shares the application's theme and adds no second copy of Tailwind.
Add the Grove styles, the editor's layout stylesheet, and both packages as sources to the application's main stylesheet.
The `@source` paths are relative to that stylesheet.

```css
@import "@schmiedmayerlab/grove-design-system/tailwind.css";
@import "@schmiedmayerlab/grove-design-system/base.css";
@import "@schmiedmayerlab/anvil-react/styles.css";

@source "../node_modules/@schmiedmayerlab/grove-design-system/dist";
@source "../node_modules/@schmiedmayerlab/anvil-react/dist";
```

Import that stylesheet in the application's entry module, and add the Tailwind plugin to its Vite configuration:

```ts
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react(), tailwindcss()] });
```

Tailwind's base styles and Grove's `base.css` apply to the whole page, as in any Grove application.
The editor follows the light and dark theme that `GroveProvider` applies.
Wrap the application in `GroveProvider` with `colorScheme="system"` to follow the system appearance.
Without `GroveProvider`, the editor uses the light theme.
Menus and dialogs render into the `root` element of the surrounding `GroveProvider`, unless that lies outside the nearest `<dialog>` element around the editor.
Otherwise they render into that `<dialog>` element, so they stay usable in a modal dialog, and without one into an element the editor places after its own, inside the editor's container.
A container that clips its content and has a CSS transform clips the menus inside it; to show them whole, give the editor a `root` outside such a container.
An editor inside a shadow root needs an open shadow root and a `root` outside it.
To embed the editor in a part of a page with its own theme, pass that part as `root`:

```tsx
import type { EditorStore } from "@schmiedmayerlab/anvil-core";
import { AnvilEditor } from "@schmiedmayerlab/anvil-react";
import { GroveProvider } from "@schmiedmayerlab/grove-design-system/GroveProvider";
import { type ComponentProps, useState } from "react";

// Without a router, links are plain anchors.
const router = { Link: (props: ComponentProps<"a">) => <a {...props} /> };

export const EmbeddedEditor = ({ store }: { store: EditorStore }) => {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setRoot} className="embedded-editor">
      <GroveProvider router={router} root={root} colorScheme="system">
        <AnvilEditor store={store} />
      </GroveProvider>
    </div>
  );
};
```

Give the editor a height where its panes are side by side.
In windows narrower than 861 pixels they are stacked, and the editor takes the height of its content:

```css
@media (min-width: 861px) {
  .embedded-editor {
    height: 40rem;
  }
}
```

The breakpoint depends on the width of the window, not of the editor.
Side by side, the columns of the panes are at least 920 pixels wide with the side panel open, or 820 pixels in windows up to 1100 pixels wide, so give the editor at least that width.

Without `root`, a `GroveProvider` with `colorScheme` or `themes` themes the whole page.

The provider sets the theme's variables and colors as inline styles on this element, so give it an element of its own.

`AnvilEditor` renders the editor and its toaster as siblings; in a grid or flex container, wrap `AnvilEditor` in one element.

## Usage

The host application creates the store and manages persistence.

```tsx
import { createEditorStore } from "@schmiedmayerlab/anvil-core";
import { AnvilEditor } from "@schmiedmayerlab/anvil-react";
import { useState } from "react";

export function QuestionnaireEditor({
  questionnaire,
  onSave,
}: {
  questionnaire: string;
  onSave: (text: string) => void;
}) {
  const [store] = useState(() => createEditorStore(questionnaire));
  return <AnvilEditor store={store} onChange={() => onSave(store.text())} />;
}
```

The store starts from the first `questionnaire`.
To edit another questionnaire, render the component with a different `key` so that it creates a new store.
Take the key from the host's own record of the opened document: the questionnaire's `id` is editable and changes while the author types.

## Host Properties

| Property               | Purpose                                                                       |
| ---------------------- | ----------------------------------------------------------------------------- |
| `store`                | The store that holds the questionnaire, created with `createEditorStore`      |
| `plugins`              | Editor plugins in order (defaults to `defaultPlugins`)                        |
| `onChange`             | Called with the questionnaire after every change of the document              |
| `externalIssues`       | Findings computed elsewhere for one revision of the document                  |
| `showJsonPanel`        | Whether to show the built-in JSON toolbar button and tab. Defaults to `true`. |
| `sidePanels`           | Extra side panel tabs that the host renders                                   |
| `renderPreviewResult`  | Renders host content from the current synthetic Preview answers               |
| `toolbar`              | Content at the start and the end of the toolbar                               |
| `uiLocale`             | Interface language, English or German                                         |
| `view`, `onViewChange` | The main view, `items` or `translations`, when the host controls it           |
| `baseline`             | The saved version as JSON text, for the Changes tab and changed translations  |
| `renderLanguageStatus` | Host content next to each language of the translation view                    |
| `validateLanguage`     | The host's reason to reject a new language tag                                |

The `onChange` callback also runs for edits that only change a source token and when those edits are undone or redone.
Use `store.text()` in the callback when saving exact JSON.

`renderPreviewResult` receives the exact Questionnaire text, the editor revision, the selected questionnaire language, and the current synthetic R4 response items.
The host controls any additional evaluation and should bind results to the same draft and answers.

### External Issues

Findings that a host computes elsewhere, such as on a server, carry the store and revision they were computed for.
The editor shows them in the outline, the inspector and the Issues tab while that store and revision are current.
An undo back to that revision shows them again.
A finding without `itemPath` is placed at the item its `path` points into.

```tsx
const [findings, setFindings] = useState<ExternalIssues>();

const check = async () => {
  const revision = store.getState().revision;
  const issues = await validateOnServer(store.text());
  setFindings({ store, revision, issues });
};

<AnvilEditor store={store} externalIssues={findings} />;
```

Validator plugins stay synchronous and run locally on every change.

### Side Panels

Set `showJsonPanel={false}` when the host provides its own full-document JSON editor.
Disabling the built-in JSON panel while it is open closes it and discards any unapplied JSON draft.

The built-in tabs are Preview, JSON, Flow and Issues, with the ids `preview`, `json`, `flow` and `issues`, and Changes with `baseline`, with the id `changes`, so host panels need other ids.
Flow lists every item in document order with its conditions, draws an edge from each referenced question to the condition, and marks conditions on missing or later items and items that it finds can never be shown.
Flow marks dependency cycles and SDC `enableWhenExpression` gates, with their details shown when the item is selected.
Flow also marks conditions that can read another instance of a repeating item, and conditions that compare with a coding without a system.
Selecting a row selects its item in the outline and the inspector, and Preview scrolls to it.
Preview offers the languages of the questionnaire's FHIR translations.
It follows the store's selected language, falls back to the primary language and then to the source text where a translation is missing, and applies the language's writing direction to the form.
Preview renderers receive that language as the optional `locale` property, which is absent for the source.
Switching languages preserves the source JSON and the preview answers.
Preview lets authors add repeating groups and fill each group's answers independently.
Nested questions under repeated answers keep their own values, and conditions read the nearest applicable question occurrence.
Reordering default choices keeps each set of follow-up answers with its choice.
Autocomplete distinguishes duplicate display labels by showing their answer details.
The preview hides unevaluated branches by default.
Pass `uiLocale` to `AnvilEditor` to choose the language of Preview controls and Flow diagnostics independently of the questionnaire.
English and German are built in, with English as the fallback.
Validation findings keep their supplied text in every UI language, in Flow as in the validation panel.
Core findings are in English.
A host can render a side panel and select items through the store.

```tsx
const reviewPanel: SidePanelDefinition = {
  id: "review",
  label: "Review",
  render: ({ store }) => (
    <ReviewNotes onSelect={(itemPath) => store.selectPath(itemPath)} />
  ),
};

<AnvilEditor store={store} sidePanels={[reviewPanel]} />;
```

### Translations

The toolbar switches between the items and the translation view.
The translation view lists every text a participant sees next to its translation into the edited language, with the language and writing direction of each.
It shows how many texts each language translates, filters the texts without a translation, and adds and removes languages.
A new tag must be a canonical BCP 47 tag that the questionnaire does not have yet, and `validateLanguage` can reject more.
Preview follows the edited language.
With `baseline`, the Changes tab lists the changes since the saved version, and the translation view marks texts whose source or translation changed.

```tsx
<AnvilEditor
  store={store}
  baseline={savedText}
  renderLanguageStatus={(language) => <ApprovalStatus language={language} />}
/>
```

### Read-Only Overview

`QuestionnaireOverview` shows the flow of a questionnaire for review and print, without an editor or a store.
It lists the answer options of each question, names the value set they come from, and marks the preselected ones. It says when a question takes several answers, which option deselects the others, and when a condition on an open choice holds only for typed free text. It also says when Grove leaves out a starting answer, uses it only in part, or cannot open the questionnaire with it.
Of a longer list it shows the first 30 options with the total count.
It lists the title, version, status and language, says when the analysis is incomplete, and marks texts without a translation into `language`.
A value set that states its own language is read in `language`, or else in the questionnaire's language.
An item gated by an `enableWhenExpression` shows the expression's text.
`digest` is shown as the host supplies it.
Source texts count as readable when the questionnaire's language is a broader or narrower form of `language`, such as `en-US` for `en`.
Input that is not a Questionnaire shows a message instead.

```tsx
<QuestionnaireOverview
  questionnaire={questionnaire}
  digest={sha256}
  language="de"
  uiLocale="de"
/>
```

## Plugins

`corePlugin` provides the R4 elements, and `standardExtensionsPlugin` provides common FHIR and SDC extensions.
Plugins can register the following entries.

| Key                   | Purpose                                                               |
| --------------------- | --------------------------------------------------------------------- |
| `sections`            | Inspector sections (for an item or for the questionnaire)             |
| `itemFields`          | React components or `extensionField(…)` entries in the item inspector |
| `questionnaireFields` | Fields in the questionnaire inspector                                 |
| `itemControls`        | Codes offered in the _Item control_ picker, from any code system      |
| `itemTemplates`       | Entries in the _Add item_ menu, e.g. a preconfigured slider           |
| `extensions`          | Labels for extension URLs in the generic extensions list              |
| `validators`          | Extra validation rules                                                |
| `refusesItemType`     | Item types a questionnaire may not use, removed from the type menus   |
| `refusesValueType`    | Value types answer options and initial values may not use             |
| `previewRenderers`    | How matching items render in the preview                              |

Plugins apply in order.
A later entry with the same ID replaces the earlier entry.
The generic _Extensions_ list hides any URL declared in a field's `extensionUrls`.

```tsx
import { getExtensionValue } from "@schmiedmayerlab/anvil-core";
import { definePlugin, extensionField } from "@schmiedmayerlab/anvil-react";

export const acmePlugin = definePlugin({
  id: "acme",
  sections: [{ id: "acme", label: "Acme", order: 45, target: "item" }],

  // Extra codes for the questionnaire-itemControl extension.
  itemControls: [
    {
      system: "https://acme.org/fhir/CodeSystem/item-control",
      code: "mood-scale",
      display: "Mood scale",
      appliesTo: ["integer"],
    },
  ],

  // A field for a custom extension, in one call.
  itemFields: [
    extensionField({
      id: "acme.sliderLabel",
      section: "acme",
      url: "https://acme.org/fhir/StructureDefinition/slider-label",
      label: "Slider label",
      valueType: "String",
      appliesTo: ["integer", "decimal"],
    }),
    // …or any React component: ({ item, update }) => …
  ],

  validators: [
    (ctx) =>
      ctx.items
        .filter(
          (v) =>
            v.item.type === "integer" &&
            !getExtensionValue(
              v.item,
              "https://acme.org/fhir/StructureDefinition/slider-label",
            ),
        )
        .map((v) => ({
          severity: "warning" as const,
          code: "acme.label",
          message: "Add a slider label",
          path: v.path,
          itemPath: v.itemPath,
        })),
  ],
});
```

Pass the plugin to the editor after the default plugins.

```tsx
<AnvilEditor store={store} plugins={[...defaultPlugins, acmePlugin]} />
```

A field component receives `{ item, uid, document, update, registry }`.
The `update` function takes an Immer recipe.
For text inputs, pass `{ coalesce: someKey }` to group keystrokes into one undo step.
Plugin fields can use the exported inspector controls, including `Field`, `TextInput`, and `ValueInput`.
`JsonValueInput` shows the message of an error that its `onChange` throws.
If a field throws, the editor displays an error in its place.

For Attachment, Coding, Quantity, and Reference inputs, `ValueInput` passes the edited member name as the second argument to `onChange`.
Apply that member edit to the existing draft object to preserve the source text of its other members.
`CodingListEditor` also accepts `onMemberChange` for editing an existing draft coding.
For documents loaded from text, use the full JSON panel or the host’s source editor for raw JSON editing.
Visual number inputs reject edits that would round the entered decimal.

The editor derives undo and redo step names from each change.
Plugins can supply labels and highlight targets.

- `update(recipe, { label: 'Set the slider label' })` names the step in the undo history.
- `elements: ['text']` on a field definition (or `extensionUrls`) lets an undo highlight that field when it changes those elements.
- ``data-flash-path={flashPath(uid, `answerOption[${i}]`)}`` on a list row lets an undo highlight just that row.

`useEditor()` also gives fields `notify(kind, message)` for notices and `confirm({ title, message })` for a confirmation dialog.
Notices show in the editor's own Grove toaster, so a host's toaster neither repeats nor hides them.
For other dialogs, `Dialog` takes a `title`, an optional `description` that also describes the dialog to assistive technology, and `onClose`; with `closeOnOutsideClick={false}`, a click outside it does not close it.

The standalone app adds its own plugins in [`packages/anvil/src/plugins`](../anvil/src/plugins/index.ts).

### Grove FHIR authoring

Supply the authoring data from the Grove FHIR SDK to opt in.

```tsx
import { questionnaireAuthoringData } from "@schmiedmayerlab/grove-fhir/questionnaire-authoring";
import {
  AnvilEditor,
  createGroveQuestionnairePlugin,
  defaultPlugins,
} from "@schmiedmayerlab/anvil-react";

const grove = createGroveQuestionnairePlugin(questionnaireAuthoringData);

<AnvilEditor store={store} plugins={[...defaultPlugins, grove]} />;
```

The questionnaire inspector shows the guide revision and offers an explicit action to apply the Grove profile, its required version algorithm, and the single subject type supplied by the SDK as `questionnaireSubjectType`.
If `_subjectType` is malformed or misaligned, or if applying the profile would replace an annotated subject type, the action explains how to resolve the alignment in JSON and leaves the Questionnaire unchanged.
The Add item menu offers a template for each catalog measurement with a quantity value or quantity components, labeled with the measurement's catalog title.
The extraction inspector lets authors set the role, apply a catalog measurement, and edit its primary code and coded unit.
When a catalog choice replaces the primary extraction code, the previous Coding stays on the item as an additional code.
A catalog quantity requires its exact unit system and code.
Its unit option displays the UCUM code; a unit of another system displays the Observation unit.
Applying a measurement also sets this display on an existing UCUM unit option with the same system and code and keeps the extensions of the display, whose translations readers ignore for UCUM units.
If an item has conflicting or unsupported unit declarations, the editor asks the author to replace them before applying the measurement.
The profile field and the extraction inspector follow `uiLocale`.
Once the profile is applied, the plugin checks the guide's static Questionnaire rules (`validateGroveQuestionnaire`), and the editor stops offering Reference items and Reference answer options.
The host supplies validation that needs the FHIR validator through the editor's external findings API.

## License

This project is licensed under the MIT License.
See [LICENSE](LICENSE) for more information.
