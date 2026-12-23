//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pinned from "./grove-fhir.json";

/** The grove-fhir release whose case files the tests read. */
export const pin = pinned;

/**
 * A local copy of the pinned release for offline runs: its archive, the unpacked archive, or a
 * grove-fhir checkout at the pinned revision.
 */
export const LOCAL_GUIDE = "ANVIL_GROVE_FHIR";

/** The local copy named by {@link LOCAL_GUIDE}, if any. */
export const localGuide = (): string | undefined => {
  const path = process.env[LOCAL_GUIDE];
  return path ? resolve(path) : undefined;
};

/** Where the setup unpacks the pinned release asset. */
export const cacheDirectory = () =>
  fileURLToPath(
    new URL(
      `../../node_modules/.cache/grove-fhir/${pin.sha256}`,
      import.meta.url,
    ),
  );

/** The directory the guide's files are read from: a local directory copy, or the cache. */
export const guideDirectory = (): string => {
  const local = localGuide();
  return local && statSync(local, { throwIfNoEntry: false })?.isDirectory() ?
      local
    : cacheDirectory();
};

/** A JSON file of the pinned grove-fhir release, such as `questionnaire/fixtures/pairs/cases.json`. */
export const guideJSON = (path: string): unknown =>
  JSON.parse(readFileSync(`${guideDirectory()}/${path}`, "utf8"));
