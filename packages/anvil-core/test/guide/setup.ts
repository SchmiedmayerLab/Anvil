//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { gunzipSync } from "node:zlib";
import { guideDirectory, pin } from "./files";

/** The regular files of a ustar archive, by path. */
const files = (archive: Buffer): Map<string, Buffer> => {
  const entries = new Map<string, Buffer>();
  // A header field ends at its first NUL byte.
  const text = (start: number, length: number) => {
    const field = archive.subarray(start, start + length);
    const end = field.indexOf(0);
    return field.toString("utf8", 0, end < 0 ? length : end);
  };
  for (let offset = 0; offset + 512 <= archive.length;) {
    const name = text(offset, 100);
    if (!name) break;
    const size = Number.parseInt(text(offset + 124, 12).trim() || "0", 8);
    const prefix = text(offset + 345, 155);
    const type = text(offset + 156, 1);
    if (type === "0" || type === "")
      entries.set(
        prefix ? `${prefix}/${name}` : name,
        archive.subarray(offset + 512, offset + 512 + size),
      );
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
};

/**
 * Downloads the pinned grove-fhir machine contract release asset once, checks its digest, and
 * unpacks it next to the dependencies, so the tests read the guide's own case files.
 */
export const setup = async () => {
  const directory = guideDirectory();
  if (existsSync(directory)) return;
  const url = `https://github.com/${pin.repository}/releases/download/${pin.tag}/${pin.asset}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok)
    throw new Error(
      `Downloading ${url} failed with status ${String(response.status)}`,
    );
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(archive).digest("hex");
  if (digest !== pin.sha256)
    throw new Error(
      `${pin.asset} has SHA-256 ${digest}, the pin names ${pin.sha256}`,
    );
  // Each run unpacks into its own directory, so concurrent first runs never share one.
  mkdirSync(dirname(directory), { recursive: true });
  const partial = mkdtempSync(`${directory}.`);
  try {
    for (const [path, content] of files(gunzipSync(archive))) {
      const target = join(partial, path);
      const inside = relative(partial, target);
      if (!inside || inside.startsWith("..") || isAbsolute(inside))
        throw new Error(
          `${pin.asset} holds a path outside the archive: ${path}`,
        );
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    renameSync(partial, directory);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    // Another run unpacked the same release first.
    if (!existsSync(directory)) throw error;
  }
};
