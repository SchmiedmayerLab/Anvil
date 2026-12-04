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
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      thresholds: {
        statements: 75.22,
        branches: 64.67,
        functions: 69.76,
        lines: 77.82,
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
