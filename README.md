<!--

This source file is part of the Anvil open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Anvil

[![Build and Test](https://github.com/SchmiedmayerLab/Anvil/actions/workflows/build-and-test.yml/badge.svg)](https://github.com/SchmiedmayerLab/Anvil/actions/workflows/build-and-test.yml)
[![Deployment](https://github.com/SchmiedmayerLab/Anvil/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/SchmiedmayerLab/Anvil/actions/workflows/deploy-pages.yml)
[![Codecov](https://codecov.io/gh/SchmiedmayerLab/Anvil/branch/main/graph/badge.svg)](https://codecov.io/gh/SchmiedmayerLab/Anvil)
[![REUSE status](https://api.reuse.software/badge/github.com/SchmiedmayerLab/Anvil)](REUSE.toml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE.md)

Anvil is an editor for [FHIR R4 Questionnaires](https://hl7.org/fhir/R4/questionnaire.html) that runs in the browser.
It imports Questionnaire JSON, lets you edit, validate and try the questionnaire, and exports it again without losing elements it does not know.
Use it as a React component in your own application or as a standalone static app.

![Anvil editing a choice question in the outline and inspector, with the live preview beside it](docs/images/editor.png#gh-light-mode-only)
![Anvil editing a choice question in the outline and inspector, with the live preview beside it](docs/images/editor~dark.png#gh-dark-mode-only)

## Editor

The outline shows the items of the questionnaire as a tree.
Select an item to edit its fields in the inspector, and drag items or use the keyboard to move and nest them.
The side panel shows the live preview, the JSON source and the validation issues.
The preview fills in the questionnaire as a respondent would, with its conditions applied.
Every document edit can be undone.

### Answer Options and Conditions

Edit answer options, contained value sets, initial values, quantity units and the conditions that show or hide an item.

![Answer options and a condition of an open-choice question in the inspector](docs/images/conditions.png#gh-light-mode-only)
![Answer options and a condition of an open-choice question in the inspector](docs/images/conditions~dark.png#gh-dark-mode-only)

### Validation

Anvil checks the questionnaire against the FHIR R4 Questionnaire rules while you edit.
Each finding appears in the outline, the inspector and the Issues tab.

![A minimum value above the maximum and a question without text, listed in the Issues tab and marked in the outline and inspector](docs/images/validation.png#gh-light-mode-only)
![A minimum value above the maximum and a question without text, listed in the Issues tab and marked in the outline and inspector](docs/images/validation~dark.png#gh-dark-mode-only)

### JSON Source

Read or edit the JSON directly.
Anvil keeps the source text of the values you do not change, including extensions such as translations.

![The JSON source of the questionnaire with its German translation extensions](docs/images/json.png#gh-light-mode-only)
![The JSON source of the questionnaire with its German translation extensions](docs/images/json~dark.png#gh-dark-mode-only)

### Import and Export

In the standalone app, open or paste a Questionnaire, pick one from a FHIR Bundle, and download or copy the result.

![Choosing one of two Questionnaires from an imported FHIR Bundle](docs/images/import.png#gh-light-mode-only)
![Choosing one of two Questionnaires from an imported FHIR Bundle](docs/images/import~dark.png#gh-dark-mode-only)

The screenshots show a synthetic sleep and wellbeing questionnaire in English with German translations.

## Embedding the Editor

Install both packages in a React 19 application.

```bash
npm install @schmiedmayerlab/anvil-core @schmiedmayerlab/anvil-react
```

The editor is built on the [Grove design system](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/design-system), so the application builds its styles with Tailwind CSS as described in the [Anvil React README](packages/anvil-react/README.md#styles).
Render the editor with a store that holds the questionnaire.
Your application decides where the questionnaire comes from and where it is saved.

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

The [Anvil React README](packages/anvil-react/README.md) describes the host properties, side panels, external validation findings and plugins.
The [Anvil Core README](packages/anvil-core/README.md) describes the store, import and export, and validation for use without a UI.

## Running the App

The standalone app adds file import and export and keeps the current draft in the browser's local storage.
It needs Node.js 24.15 or later and npm 12.
Run these commands from the repository root.

```bash
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).
The app starts with a synthetic example questionnaire.
`npm run build` produces a static site in `packages/anvil/dist` that works at a domain root or under any sub-path.

## Features

- Import a Questionnaire or select one from a FHIR Bundle.
- Organize questions and groups using the outline and edit their fields in the inspector.
- Configure conditional questions, coded answers, contained value sets, and quantity units.
- Follow which questions depend on which answers in the flow view, which also marks conditions on missing or later items and items that can never be shown.
- See validation findings while you edit and try the questionnaire in the interactive preview.
- Edit or export the questionnaire as JSON and undo or redo document edits.
- Resume the current draft from the browser's local storage.

## Packages

| Package                                                | Use it for                                                                                                     |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| [`@schmiedmayerlab/anvil-core`](packages/anvil-core)   | The questionnaire model, import and export, validation, the plugin registry and the undo store, without any UI |
| [`@schmiedmayerlab/anvil-react`](packages/anvil-react) | The editor UI for React applications, with host properties and plugins                                         |
| [`anvil`](packages/anvil)                              | The standalone static app with browser storage, import and export                                              |

```mermaid
flowchart LR
  accTitle: Anvil Packages
  accDescr: Anvil Core uses Grove FHIR. Anvil React uses Anvil Core. The Anvil app and other applications use Anvil React.
  fhir["@schmiedmayerlab/grove-fhir"] --> core["@schmiedmayerlab/anvil-core"]
  core --> react["@schmiedmayerlab/anvil-react"]
  react --> app["anvil app"]
  react --> host["Other applications"]
```

The library packages export ESM with TypeScript declarations and share a version.
Anvil Core uses the questionnaire schemas from [Grove FHIR](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/fhir).

## Contributing

The [development guide](docs/development.md) covers validation, the documentation screenshots, static hosting and releases.
See the [repository working instructions](AGENTS.md) for the rules that apply to changes.

Contributions to this project are welcome.
Please make sure to read the [contribution guidelines](https://github.com/SchmiedmayerLab/.github/blob/main/CONTRIBUTING.md) and the [contributor covenant code of conduct](https://github.com/SchmiedmayerLab/.github/blob/main/CODE_OF_CONDUCT.md) first.
You can find a list of contributors in the [CONTRIBUTORS.md](CONTRIBUTORS.md) file.

## License

This project is licensed under the MIT License.
See [LICENSE.md](LICENSE.md) for more information.

## Citation

If you use this software, please cite it using the metadata in [CITATION.cff](CITATION.cff), which GitHub surfaces through the [_Cite this repository_](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-citation-files) button.

## Our Research

For more information, visit the [Schmiedmayer Lab GitHub organization](https://github.com/SchmiedmayerLab).

![Schmiedmayer Lab](https://raw.githubusercontent.com/SchmiedmayerLab/.github/main/assets/footer-light.png#gh-light-mode-only)
![Schmiedmayer Lab](https://raw.githubusercontent.com/SchmiedmayerLab/.github/main/assets/footer-dark.png#gh-dark-mode-only)
