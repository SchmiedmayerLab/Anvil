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

Anvil is a browser-based editor for [FHIR R4 Questionnaires](https://hl7.org/fhir/R4/questionnaire.html).
It imports Questionnaire JSON and lets you edit, validate, preview, and export it in the browser.

## Getting Started

Use Node.js 24 and npm 12.0.2.
Run these commands from the repository root.

```bash
npm ci
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).
The app includes synthetic example questionnaires.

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
  core["@schmiedmayerlab/anvil-core"] --> react["@schmiedmayerlab/anvil-react"]
  react --> app["anvil app"]
  react --> host["Other applications"]
  fhir["@schmiedmayerlab/grove-fhir"] --> core
```

The library workspaces export ESM with TypeScript declarations and share a version.
The standalone app is a private workspace.
Anvil Core uses questionnaire schemas from [Grove FHIR](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/fhir).
Anvil React uses Anvil Core and expects React 19 and React DOM 19 in the host application.
The [Anvil React README](packages/anvil-react/README.md) describes how to embed the editor and write plugins.

## Development

See the [development guide](docs/development.md) for validation, static hosting, and release preparation.

## Contributing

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
