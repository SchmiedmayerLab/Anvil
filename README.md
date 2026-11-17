# Anvil

A web-based editor for [FHIR R4 Questionnaires](https://hl7.org/fhir/R4/questionnaire.html). It runs entirely in the browser: no server, no backend. You can import JSON, edit, validate, preview and export.

## Quick start

```bash
pnpm install
pnpm dev        # http://localhost:5173
```

Other scripts, run from the repository root:

| Command          | What it does                                     |
| ---------------- | ------------------------------------------------ |
| `pnpm build`     | Production build of the app → `packages/anvil/dist` |
| `pnpm preview`   | Serve that build locally                         |
| `pnpm test`      | Unit and component tests (Vitest)                |
| `pnpm typecheck` | TypeScript in every package                      |
| `pnpm lint`      | ESLint                                           |
| `pnpm check`     | All three checks                                 |

Needs Node 22+ and pnpm 10 (`corepack enable` picks the pinned version).

## What it does

- **Import**: open a `.json` file, drop it on the window, or paste JSON. It accepts a `Questionnaire`, or a `Bundle` and lets you pick one of its Questionnaires.
- **Export**: download or copy the JSON. Empty values are removed and keys follow FHIR element order. Elements the editor doesn't know survive the round trip unchanged.
- **Edit**: an outline with drag and drop and keyboard moves, plus an inspector for every R4 item element: answer options, initial values, conditions (`enableWhen`) and extensions. Renaming a `linkId` updates the conditions that point at it. Every edit can be undone.
- **Validate**: checks run on every change and cover:
  - structure: element names, cardinality, primitive formats;
  - the Questionnaire invariants `que-0` … `que-13`;
  - broken `enableWhen` references and mismatched answer types;
  - common mistakes, such as a choice question with no options.

  Issues show next to the field, in the outline and in the Issues tab.
- **Preview**: a fillable form that applies `enableWhen` live and honours the standard item controls.
- **JSON tab**: edit the raw JSON and apply it.
- **Autosave**: the current questionnaire is kept in the browser's localStorage.

## Repository layout

```
packages/
  anvil-core/   Generic editor library: FHIR model, import/export, validation,
                React UI and the plugin API. Knows nothing about our own extensions.
  anvil/        The app we deploy. Renders anvil-core's editor and adds our own
                plugins (src/plugins). Depends on anvil-core.
```

`anvil-core` exports TypeScript source; the app's Vite build compiles it, so there is no separate library build step.

## Extending the editor (plugins)

Everything in the inspector comes from plugins, including the built-in fields: `corePlugin` provides the R4 elements and `standardExtensionsPlugin` provides the common FHIR/SDC extensions. A plugin can contribute any of these:

| Key                   | Purpose                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| `sections`            | Inspector sections (for an item or for the questionnaire)               |
| `itemFields`          | Fields in the item inspector; React components or `extensionField(…)`   |
| `questionnaireFields` | Fields in the questionnaire inspector                                   |
| `itemControls`        | Codes offered in the *Item control* picker, from any code system        |
| `itemTemplates`       | Entries in the *Add item* menu, e.g. a preconfigured slider             |
| `extensions`          | Labels for extension URLs in the generic extensions list               |
| `validators`          | Extra validation rules                                                  |
| `previewRenderers`    | How matching items render in the preview                                |

Plugins apply in order. When a later plugin registers something with the same id, it replaces the earlier entry, which is how you override a built-in field. Fields that edit an extension declare its URL (`extensionUrls`); the generic *Extensions* list then hides that URL, so the extension isn't edited in two places.

```tsx
import { definePlugin, extensionField, getExtensionValue } from 'anvil-core';

export const acmePlugin = definePlugin({
  id: 'acme',
  sections: [{ id: 'acme', label: 'Acme', order: 45, target: 'item' }],

  // Extra codes for the questionnaire-itemControl extension.
  itemControls: [
    { system: 'https://acme.org/fhir/CodeSystem/item-control', code: 'mood-scale', display: 'Mood scale', appliesTo: ['integer'] },
  ],

  // A field for a custom extension, in one call.
  itemFields: [
    extensionField({
      id: 'acme.sliderLabel',
      section: 'acme',
      url: 'https://acme.org/fhir/StructureDefinition/slider-label',
      label: 'Slider label',
      valueType: 'String',
      appliesTo: ['integer', 'decimal'],
    }),
    // …or any React component: ({ item, update }) => …
  ],

  validators: [
    (ctx) =>
      ctx.items
        .filter((v) => v.item.type === 'integer' && !getExtensionValue(v.item, 'https://acme.org/fhir/StructureDefinition/slider-label'))
        .map((v) => ({ severity: 'warning' as const, code: 'acme.label', message: 'Add a slider label', path: v.path, itemPath: v.itemPath })),
  ],
});
```

Then pass it to the editor:

```tsx
<AnvilEditor plugins={[acmePlugin]} />
```

A field component receives `{ item, uid, document, update, registry }`. `update` takes an immer recipe: `update((draft) => { draft.text = 'Hi'; })`. For text inputs, pass `{ coalesce: someKey }` so typing a word becomes one undo step. The inspector's controls (`Field`, `TextInput`, `NumberInput`, `Select`, `Checkbox`, `ValueInput`, `CodingInput`, …) are exported, so plugin fields can match the built-in ones. A field that throws shows an error box in its place; the rest of the editor keeps working.

Anvil's own additions go in [`packages/anvil/src/plugins`](packages/anvil/src/plugins/index.ts).

## Deployment

`pnpm build` produces a static site in `packages/anvil/dist`. Asset URLs are relative and the app has no client-side routes, so the same build works at a domain root or under any sub-path. No rewrites or server configuration are needed.

### GitHub Pages

[`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) builds and publishes the app on every push to `main`; it can also be started by hand from the Actions tab.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

### S3

```bash
scripts/deploy-s3.sh <bucket> [prefix]
```

The script builds the app and syncs it to `s3://<bucket>/<prefix>/` with the AWS CLI, using your usual AWS credentials (`AWS_PROFILE` and so on). Files under `assets/` have hashed names and are cached for a year; `index.html` is always revalidated. Serve the bucket with S3 static website hosting or through CloudFront, with `index.html` as the default root object.
