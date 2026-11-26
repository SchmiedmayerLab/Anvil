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
    files: ["src/FileActions.tsx"],
    rules: {
      // The questionnaires of a Bundle have no identity besides their position.
      "@eslint-react/no-array-index-key": "off",
    },
  },
];

export default config;
