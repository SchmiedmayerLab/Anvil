//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["test/**/*.test.{ts,tsx}"],
    globalSetup: ["test/guide/setup.ts"],
    coverage: {
      provider: "v8",
      thresholds: {
        statements: 64.43,
        branches: 52.7,
        functions: 59.41,
        lines: 67.84,
      },
      include: ["src/**"],
      reporter: [
        "text-summary",
        [
          "lcov",
          {
            projectRoot: decodeURIComponent(
              new URL("../..", import.meta.url).pathname,
            ),
          },
        ],
      ],
    },
  },
});
