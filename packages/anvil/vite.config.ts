//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `base: './'` makes every asset URL relative, so the same build works at a
// domain root (S3, custom domain) and under a sub-path (GitHub Pages project
// sites such as https://<org>.github.io/<repo>/). The app has no client-side
// routes, so no server rewrites are needed either.
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "dist",
  },
  test: {
    globals: true,
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      thresholds: {
        statements: 63.8,
        branches: 37.09,
        functions: 53.33,
        lines: 69.38,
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
