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

/**
 * The grove-fhir revision whose case files the tests read: a release asset when the pin names a
 * tag and an asset, otherwise GitHub's source archive of the revision.
 */
export interface GuidePin {
  repository: string;
  revision: string;
  /** The SHA-256 digest of the downloaded archive. */
  sha256: string;
  tag?: string;
  asset?: string;
}

export const pin: GuidePin = pinned;

/** Whether the pin names a release asset, not only a revision. */
export const pinsRelease = Boolean(pin.tag && pin.asset);

/** The archive the pin names, and where to download it. */
export const archive = (): { name: string; url: string } =>
  pin.tag && pin.asset ?
    {
      name: pin.asset,
      url: `https://github.com/${pin.repository}/releases/download/${pin.tag}/${pin.asset}`,
    }
  : {
      name: `the source archive of ${pin.revision}`,
      url: `https://github.com/${pin.repository}/archive/${pin.revision}.tar.gz`,
    };

/**
 * A local copy of the pinned guide for offline runs: its archive, an unpacked release archive, or
 * a grove-fhir checkout at the pinned revision.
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
