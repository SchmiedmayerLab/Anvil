<!--

This source file is part of the Anvil open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Anvil Core

The Anvil editor workspace provides FHIR questionnaire editing, validation, and the React interface.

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
| `previewRenderers`    | How matching items render in the preview                              |

Plugins apply in order.
A later entry with the same ID replaces the earlier entry.
The generic _Extensions_ list hides any URL declared in a field's `extensionUrls`.

```tsx
import { definePlugin, extensionField, getExtensionValue } from "anvil-core";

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

Pass the plugin to the editor.

```tsx
<AnvilEditor plugins={[acmePlugin]} />
```

A field component receives `{ item, uid, document, update, registry }`.
The `update` function takes an Immer recipe.
For text inputs, pass `{ coalesce: someKey }` to group keystrokes into one undo step.
Plugin fields can use the exported inspector controls, including `Field`, `TextInput`, and `ValueInput`.
If a field throws, the editor displays an error in its place.

The editor derives undo and redo step names from each change.
Plugins can supply labels and highlight targets.

- `update(recipe, { label: 'Set the slider label' })` names the step in the undo history.
- `elements: ['text']` on a field definition (or `extensionUrls`) lets an undo highlight that field when it changes those elements.
- ``data-flash-path={flashPath(uid, `answerOption[${i}]`)}`` on a list row lets an undo highlight just that row.

`useEditor()` also gives fields `notify(kind, message)` for notices and `confirm({ title, message })` for a confirmation dialog.

Anvil's own additions go in [`packages/anvil/src/plugins`](../anvil/src/plugins/index.ts).
