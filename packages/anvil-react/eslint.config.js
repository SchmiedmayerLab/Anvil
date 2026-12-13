//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { getEslintReactConfig } from "@schmiedmayerlab/grove-configurations";

const config = [
  ...getEslintReactConfig({ tsconfigRootDir: import.meta.dirname }),
  {
    files: ["tsdown.config.ts"],
    rules: {
      // tsdown reads its configuration from the default export.
      "import-x/no-default-export": "off",
    },
  },
  {
    files: [
      "src/plugins/core/EnableWhenField.tsx",
      "src/plugins/core/answerFields.tsx",
      "src/plugins/core/generalFields.tsx",
      "src/plugins/core/valueSetFields.tsx",
      "src/plugins/standard/units.tsx",
      "src/preview/controls.tsx",
      "src/ui/AnvilEditor.tsx",
      "src/ui/SidePanel.tsx",
      "src/ui/controls.tsx",
    ],
    rules: {
      // The entries in these lists have no identity besides their position.
      "@eslint-react/no-array-index-key": "off",
    },
  },
  {
    files: ["test/history.test.tsx"],
    rules: {
      // These fixtures use canonical FHIR system and value set identifiers, not network requests.
      "sonarjs/no-clear-text-protocols": "off",
    },
  },
];

export default config;
