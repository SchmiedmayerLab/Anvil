//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { preparePages } from "./prepare-pages.mjs";

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), "anvil-pages-"));
  temporaryDirectories.push(root);

  await Promise.all([
    mkdir(join(root, "deploy"), { recursive: true }),
    mkdir(join(root, "packages/anvil/dist/assets"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(root, "deploy/stale.txt"), "stale"),
    writeFile(join(root, "packages/anvil/dist/index.html"), "app"),
    writeFile(join(root, "packages/anvil/dist/assets/index.js"), "script"),
  ]);
  return root;
};

describe("Pages artifact preparation", () => {
  it("copies the built app into a clean deployment directory", async () => {
    const root = await fixture();

    await preparePages(root);

    await assert.rejects(readFile(join(root, "deploy/stale.txt")));
    assert.equal(
      await readFile(join(root, "deploy/index.html"), "utf8"),
      "app",
    );
    assert.equal(
      await readFile(join(root, "deploy/assets/index.js"), "utf8"),
      "script",
    );
  });
});
