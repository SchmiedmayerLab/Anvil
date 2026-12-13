//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const rootManifest = JSON.parse(
  await readFile(resolve(repositoryRoot, "package.json"), "utf8"),
);

const workspacePackages = await Promise.all(
  rootManifest.workspaces.map(async (workspace) => ({
    workspace,
    manifest: JSON.parse(
      await readFile(
        resolve(repositoryRoot, workspace, "package.json"),
        "utf8",
      ),
    ),
  })),
);
const publicPackages = workspacePackages.filter(
  ({ manifest }) => !manifest.private,
);
if (publicPackages.length === 0) {
  console.log("No public packages to verify.");
  process.exit(0);
}
const workspaceVersions = new Map(
  publicPackages.map(({ manifest }) => [manifest.name, manifest.version]),
);

const outputDirectory = process.argv[2] && resolve(process.argv[2]);
if (outputDirectory) await mkdir(outputDirectory, { recursive: true });

const packOutput = execFileSync(
  "npm",
  [
    "pack",
    "--json",
    "--ignore-scripts",
    "--offline",
    ...(outputDirectory ?
      ["--pack-destination", outputDirectory]
    : ["--dry-run"]),
    ...publicPackages.flatMap(({ workspace }) => ["--workspace", workspace]),
  ],
  {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      npm_config_cache: resolve(tmpdir(), "anvil-npm-cache"),
    },
    maxBuffer: 32 * 1024 * 1024,
  },
);
const packMetadata = JSON.parse(packOutput);
// npm 12 keys workspace metadata by package name; npm 11 returned an array.
const packs =
  Array.isArray(packMetadata) ? packMetadata : Object.values(packMetadata);
const packsByName = new Map(packs.map((pack) => [pack.name, pack]));
const errors = [];

const check = (condition, message) => {
  if (!condition) errors.push(message);
};

const exportTargets = (value) => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(exportTargets);
  if (value && typeof value === "object") {
    return Object.values(value).flatMap(exportTargets);
  }
  return [];
};

const forbiddenPackageFile = (path) =>
  /(^|\/)(coverage|test|tests|\.storybook)(\/|$)/.test(path) ||
  /^dist\/src\/.*\.(?:[cm]?js|d\.ts)(?:\.map)?$/.test(path) ||
  /\.(spec|stories|test)\./.test(path) ||
  path.endsWith(".tsbuildinfo") ||
  path.includes("eslint_report");

for (const { manifest } of publicPackages) {
  const label = manifest.name;
  const pack = packsByName.get(label);
  check(pack, `${label}: npm did not produce package metadata`);
  if (!pack) continue;
  check(
    pack.version === manifest.version,
    `${label}: unexpected version ${pack.version}`,
  );

  const packageFiles = new Set(pack.files.map(({ path }) => path));
  const licenseCount = pack.files.filter(
    ({ path }) => path === "LICENSE",
  ).length;
  check(licenseCount === 1, `${label}: expected exactly one LICENSE file`);
  check(packageFiles.has("README.md"), `${label}: README.md is not published`);

  for (const { path } of pack.files) {
    check(
      !forbiddenPackageFile(path),
      `${label}: unexpected package file ${path}`,
    );
  }

  for (const target of [
    manifest.main,
    manifest.types,
    ...exportTargets(manifest.exports),
  ].filter(Boolean)) {
    const normalizedTarget = target.replace(/^\.\//, "");
    check(
      packageFiles.has(normalizedTarget),
      `${label}: package target ${target} is missing`,
    );
  }

  for (const dependencyField of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    for (const [dependencyName, dependencyVersion] of Object.entries(
      manifest[dependencyField] ?? {},
    )) {
      const workspaceVersion = workspaceVersions.get(dependencyName);
      if (!workspaceVersion) continue;

      check(
        dependencyVersion === workspaceVersion,
        `${label}: ${dependencyName} must use workspace version ${workspaceVersion}`,
      );
    }
  }
}

check(
  packs.length === publicPackages.length,
  `expected ${publicPackages.length} packages but npm described ${packs.length}`,
);
check(
  new Set(publicPackages.map(({ manifest }) => manifest.version)).size === 1,
  "all published workspace packages must use the same version",
);

if (errors.length > 0) {
  throw new Error(`Package verification failed:\n- ${errors.join("\n- ")}`);
}

const fileCount = packs.reduce((total, pack) => total + pack.entryCount, 0);
console.log(`Verified ${packs.length} packages containing ${fileCount} files.`);
