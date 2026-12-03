//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { readFile, writeFile } from "node:fs/promises";

const version = process.argv[2];
const identifier = String.raw`(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)`;
const semver = new RegExp(
  String.raw`^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-${identifier}(?:\.${identifier})*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$`,
);
if (!version || semver.exec(version)?.[0] !== version) {
  throw new Error("Use a bare semantic version such as 0.1.0.");
}

const corePath = new URL(
  "../packages/anvil-core/package.json",
  import.meta.url,
);
const reactPath = new URL(
  "../packages/anvil-react/package.json",
  import.meta.url,
);
const core = JSON.parse(await readFile(corePath, "utf8"));
const react = JSON.parse(await readFile(reactPath, "utf8"));

core.version = version;
react.version = version;
react.dependencies[core.name] = version;

await writeFile(corePath, `${JSON.stringify(core, null, 2)}\n`);
await writeFile(reactPath, `${JSON.stringify(react, null, 2)}\n`);
