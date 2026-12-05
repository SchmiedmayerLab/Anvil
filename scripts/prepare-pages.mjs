//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { cp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

/** Copy the built app into a clean Pages artifact directory. */
export const preparePages = async (root = repositoryRoot) => {
  const deploymentDirectory = resolve(root, "deploy");

  await rm(deploymentDirectory, { force: true, recursive: true });
  await cp(resolve(root, "packages/anvil/dist"), deploymentDirectory, {
    recursive: true,
  });
};

const isDirectExecution =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isDirectExecution) await preparePages();
