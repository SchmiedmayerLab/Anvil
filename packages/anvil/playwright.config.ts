//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { defineConfig } from "@playwright/test";

// Captures the documentation screenshots; see docs/development.md.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "documentation.capture.ts",
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  reporter: "list",
  use: {
    browserName: "chromium",
    baseURL: "http://127.0.0.1:4179",
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
    colorScheme: "light",
    trace: "off",
    video: "off",
    screenshot: "off",
  },
  webServer: {
    command: "vite --host 127.0.0.1 --port 4179 --strictPort",
    url: "http://127.0.0.1:4179",
    reuseExistingServer: false,
  },
});
