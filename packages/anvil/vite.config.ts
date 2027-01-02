//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `base: './'` makes every asset URL relative, so the same build works at a
// domain root (S3, custom domain) and under a sub-path (GitHub Pages project
// sites such as https://<org>.github.io/<repo>/). The app has no client-side
// routes, so no server rewrites are needed either.
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
  },
  test: {
    globals: true,
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
    coverage: {
      provider: "v8",
      thresholds: {
        statements: 78.64,
        branches: 53.48,
        functions: 76.08,
        lines: 83.62,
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
