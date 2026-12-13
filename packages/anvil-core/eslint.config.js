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
    files: ["src/fhir/values.ts"],
    rules: {
      // These expressions reproduce the normative FHIR R4 date and dateTime formats.
      "sonarjs/regex-complexity": "off",
    },
  },
  {
    files: ["src/json.ts", "src/fhir/extensions.ts"],
    rules: {
      // The type parameter lets callers name the shape they expect from untrusted JSON.
      "@typescript-eslint/no-unnecessary-type-parameters": "off",
    },
  },
  {
    files: ["test/validation.test.ts"],
    rules: {
      // These fixtures use canonical FHIR system and value set identifiers, not network requests.
      "sonarjs/no-clear-text-protocols": "off",
    },
  },
];

export default config;
