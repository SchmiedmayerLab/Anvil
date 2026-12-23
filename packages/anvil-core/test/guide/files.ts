//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pinned from "./grove-fhir.json";

/** The grove-fhir release whose case files the tests read. */
export const pin = pinned;

/** Where the setup unpacks the pinned release asset. */
export const guideDirectory = () =>
  fileURLToPath(
    new URL(
      `../../node_modules/.cache/grove-fhir/${pin.sha256}`,
      import.meta.url,
    ),
  );

/** A JSON file of the pinned grove-fhir release, such as `questionnaire/fixtures/pairs/cases.json`. */
export const guideJSON = (path: string): unknown =>
  JSON.parse(readFileSync(`${guideDirectory()}/${path}`, "utf8"));
