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
    setupFiles: ["test/setup.ts"],
    // The slowest tests take about half a second, but ten times as long on a machine under heavy load.
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
      thresholds: {
        statements: 74.02,
        branches: 64.1,
        functions: 69.76,
        lines: 77.14,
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
