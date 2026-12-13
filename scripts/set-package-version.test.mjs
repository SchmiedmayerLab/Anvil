//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("prepares coordinated versions and keeps the exact React dependency", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "anvil-package-version-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  await mkdir(join(root, "scripts"));
  const script = join(root, "scripts/set-package-version.mjs");
  await cp(new URL("./set-package-version.mjs", import.meta.url), script);

  for (const workspace of ["anvil-core", "anvil-react", "anvil"]) {
    const workspacePath = join(root, "packages", workspace);
    await mkdir(workspacePath, { recursive: true });
    await cp(
      new URL(`../packages/${workspace}/package.json`, import.meta.url),
      join(workspacePath, "package.json"),
    );
  }

  const manifest = async (workspace) =>
    JSON.parse(
      await readFile(join(root, "packages", workspace, "package.json"), "utf8"),
    );
  const standalone = await manifest("anvil");
  for (const version of ["0.1.0", "0.2.0-beta.1"]) {
    const result = spawnSync(process.execPath, [script, version], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const core = await manifest("anvil-core");
    const react = await manifest("anvil-react");
    assert.equal(core.version, version);
    assert.equal(react.version, version);
    assert.equal(react.dependencies[core.name], version);
    assert.deepEqual(await manifest("anvil"), standalone);
  }

  for (const invalid of [
    "",
    "v0.1.0",
    "0.01.0",
    "0.1.0-beta.01",
    "0.1.0+build.1",
    "0.1.0\n",
  ]) {
    const result = spawnSync(process.execPath, [script, invalid], {
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Use a bare semantic version/);
  }
  assert.equal((await manifest("anvil-core")).version, "0.2.0-beta.1");
  assert.equal((await manifest("anvil-react")).version, "0.2.0-beta.1");
});
