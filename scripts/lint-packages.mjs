//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifest = JSON.parse(
  await readFile(resolve(repositoryRoot, "package.json"), "utf8"),
);
const environment = {
  ...process.env,
  npm_config_cache: resolve(tmpdir(), "anvil-npm-cache"),
};

const run = (command, arguments_) => {
  execFileSync(command, arguments_, {
    cwd: repositoryRoot,
    env: environment,
    stdio: "inherit",
  });
};

const publicWorkspaces = (
  await Promise.all(
    manifest.workspaces.map(async (workspace) => ({
      workspace,
      manifest: JSON.parse(
        await readFile(
          resolve(repositoryRoot, workspace, "package.json"),
          "utf8",
        ),
      ),
    })),
  )
).filter(({ manifest: workspaceManifest }) => !workspaceManifest.private);

for (const { workspace } of publicWorkspaces) {
  run("npm", ["exec", "--offline", "--", "publint", "--strict", workspace]);
}

for (const { workspace, manifest: workspaceManifest } of publicWorkspaces) {
  // Anvil packages intentionally expose ESM-only entry points.
  const arguments_ = [
    "exec",
    "--offline",
    "--",
    "attw",
    "--pack",
    workspace,
    "--profile",
    "esm-only",
  ];
  // Stylesheet entry points have no TypeScript declarations.
  const stylesheets = Object.keys(workspaceManifest.exports ?? {}).filter(
    (entry) => entry.endsWith(".css"),
  );
  if (stylesheets.length > 0) {
    arguments_.push("--exclude-entrypoints", ...stylesheets);
  }
  run("npm", arguments_);
}
