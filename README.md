<!--

This source file is part of the Anvil open-source project

SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)

SPDX-License-Identifier: MIT

-->

# Anvil

[![Build and Test](https://github.com/SchmiedmayerLab/anvil/actions/workflows/build-and-test.yml/badge.svg)](https://github.com/SchmiedmayerLab/anvil/actions/workflows/build-and-test.yml)
[![Deployment](https://github.com/SchmiedmayerLab/anvil/actions/workflows/deployment.yml/badge.svg)](https://github.com/SchmiedmayerLab/anvil/actions/workflows/deployment.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE.md)

A web-based editor for [FHIR R4 Questionnaires](https://hl7.org/fhir/R4/questionnaire.html).
It runs entirely in the browser, with no server.
You can import JSON, edit, validate, preview and export.

## Quick Start

Anvil needs Node.js 24 and npm 12.

```bash
npm ci
npm run dev        # http://localhost:5173
```

## Features

- **Import**: open a `.json` file, drop it on the window, or paste JSON. It accepts a `Questionnaire`, or a `Bundle` and lets you pick one of its Questionnaires.
- **Export**: download or copy the JSON. Empty values are removed and keys follow FHIR element order. Elements the editor doesn't know survive the round trip unchanged.
- **Outline**: drag items to reorder or nest them, or use the keyboard (↑↓ select, ⌥↑↓ move, ⌥←→ nest). Right-click an item for the rest: add an item below or inside, duplicate, move, copy its link ID or JSON, delete. Deleting asks first and says what goes with it.
- **Inspector**: every R4 item element, including answer options, initial values, conditions (`enableWhen`) and extensions. List rows reorder by their drag handle (or ↑↓ on the focused handle). Renaming a `linkId` updates the conditions that point at it.
- **Coded answers**: _Convert to codes_ turns text answer options into coded ones and updates the conditions that used them. _Move to shared value set_ moves a question's options into a value set other questions can use.
- **Value sets**: define ValueSets inside the questionnaire (`contained`) and point questions at them (`answerValueSet: "#id"`). Edit them in the questionnaire's _Value sets_ section or right on a question that uses one; renaming one updates every reference.
- **Units**: quantity questions list the units they accept (`questionnaire-unitOption`, UCUM by default, with suggestions) or take them from a value set (`questionnaire-unitValueSet`).
- **Undo and redo**: every edit can be undone. Hovering the buttons lists the steps, and clicking one goes back (or forward) to it. After an undo or redo the changed item is selected, the changed value flashes, and a notice says what changed, with a button to reverse it.
- **Validate**: checks run on every change and cover:
  - structure: element names, cardinality, primitive formats;
  - the Questionnaire invariants `que-0` … `que-13`;
  - contained resources and value sets (`dom-2`, `dom-3`, `dom-4`, `vsd-1`, statuses, missing or duplicate codes);
  - broken `enableWhen` references, mismatched answer types and answers that are not among the options or in the value set;
  - common mistakes, such as a choice question with no options or units on a non-quantity question.

  Issues show next to the field, in the outline and in the Issues tab.

- **Preview and JSON**: a side panel, opened from the toolbar's _Preview_ and _JSON_ buttons or the validation status. The preview is a fillable form that applies `enableWhen` live and honours the standard item controls, value set answers and unit pickers. The JSON tab lets you edit the raw JSON and apply it. The panel starts closed.
- **Autosave**: the app keeps the current questionnaire in the browser's localStorage.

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

The two libraries are published to npm in one coordinated version and export compiled JavaScript with type declarations.
The [anvil-react README](packages/anvil-react/README.md) shows how to embed the editor and write plugins.

## Development

Run these commands from the repository root:

| Command                 | Purpose                                                      |
| ----------------------- | ------------------------------------------------------------ |
| `npm run build`         | Build every workspace; the app goes to `packages/anvil/dist` |
| `npm run preview`       | Serve the app build locally                                  |
| `npm test`              | Run the repository script tests and the workspace tests      |
| `npm run test:coverage` | Run the workspace tests with coverage                        |
| `npm run typecheck`     | Type-check every workspace                                   |
| `npm run lint:ci`       | Lint every workspace with no warnings allowed                |
| `npm run analyze`       | Check dead files, dependencies, exports and import cycles    |
| `npm run validate`      | Run the complete validation suite used before review         |

ESLint and Prettier use the shared [`@schmiedmayerlab/grove-configurations`](https://github.com/SchmiedmayerLab/grove-ts/tree/main/packages/configurations).
Use `--workspace` to target one package, for example `npm test --workspace @schmiedmayerlab/anvil-core`.

## Deployment

The [npm workflow](.github/workflows/deployment.yml) publishes the public packages with Trusted Publishing after a GitHub release is published from a signed tag.
The [Pages workflow](.github/workflows/deploy-pages.yml) deploys the standalone app independently from the same GitHub release.
Pull requests and `main` only build and check the app.
A manual run of the npm workflow validates package preparation.

The app build is a static site in `packages/anvil/dist`.
Asset URLs are relative and the app has no client-side routes, so the same build works at a domain root or under any sub-path, without rewrites or server configuration.

To host it in S3 instead, run:

```bash
scripts/deploy-s3.sh <bucket> [prefix]
```

The script builds the app and syncs it to `s3://<bucket>/<prefix>/` with the AWS CLI and your usual AWS credentials (`AWS_PROFILE` and so on).
Files under `assets/` have hashed names and are cached for a year; `index.html` is always revalidated.
Serve the bucket with S3 static website hosting or through CloudFront, with `index.html` as the default root object.

### Releases

Packages use one bare semantic version such as `0.1.0`; prerelease versions such as `0.2.0-beta.1` use the npm `next` tag.
For the initial versions, use the shared npm workflow to validate package preparation and list the unpublished package names in `unpublishedPackages`.
From a clean checkout of the approved release commit, verify the existing signed tag with `git verify-tag` and confirm GitHub verifies that same tag on the release commit.
Build and inspect the exact versioned archives and verify their installation in a separate project.
Stage the archives in an interactive npm session and approve them with two-factor authentication, core first and React second.
The [npm staged publishing documentation](https://docs.npmjs.com/staged-publishing/) describes the staging and approval commands.

After package creation, configure `deployment.yml` as the trusted publisher for both packages before the next approved release:

```bash
npm login
npm run configure:trusted-publishing -- --packages '*'
```

## Contributing

Contributions to this project are welcome. Please make sure to read the [contribution guidelines](https://github.com/SchmiedmayerLab/.github/blob/main/CONTRIBUTING.md) and the [contributor covenant code of conduct](https://github.com/SchmiedmayerLab/.github/blob/main/CODE_OF_CONDUCT.md) first. You can find a list of contributors in the [CONTRIBUTORS.md](CONTRIBUTORS.md) file.

## License

This project is licensed under the MIT License. See [LICENSE.md](LICENSE.md) for more information.

## Citation

If you use this software, please cite it using the metadata in [CITATION.cff](CITATION.cff), which GitHub surfaces through the [_Cite this repository_](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-citation-files) button.

## Our Research

For more information, visit the [Schmiedmayer Lab GitHub organization](https://github.com/SchmiedmayerLab).

![Schmiedmayer Lab](https://raw.githubusercontent.com/SchmiedmayerLab/.github/main/assets/footer-light.png#gh-light-mode-only)
![Schmiedmayer Lab](https://raw.githubusercontent.com/SchmiedmayerLab/.github/main/assets/footer-dark.png#gh-dark-mode-only)
