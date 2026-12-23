//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import { cacheDirectory, LOCAL_GUIDE, localGuide, pin } from "./files";

const text = (block: Buffer) => {
  const end = block.indexOf(0);
  return block.toString("utf8", 0, end < 0 ? block.length : end);
};

/** The `path` record of a pax extended header. */
const paxPath = (records: Buffer): string | undefined => {
  for (let offset = 0; offset < records.length;) {
    const space = records.indexOf(0x20, offset);
    const length = Number(records.toString("utf8", offset, space));
    if (space < 0 || !Number.isInteger(length) || length <= 0) return undefined;
    const record = records.toString("utf8", space + 1, offset + length - 1);
    if (record.startsWith("path=")) return record.slice("path=".length);
    offset += length;
  }
  return undefined;
};

/** The regular files of a tar archive, by path; long names may come from pax or GNU headers. */
const files = (archive: Buffer): Map<string, Buffer> => {
  const entries = new Map<string, Buffer>();
  let longName: string | undefined;
  for (let offset = 0; offset + 512 <= archive.length;) {
    const header = archive.subarray(offset, offset + 512);
    const name = text(header.subarray(0, 100));
    if (!name) break;
    const size = Number.parseInt(
      text(header.subarray(124, 136)).trim() || "0",
      8,
    );
    const type = text(header.subarray(156, 157));
    const prefix = text(header.subarray(345, 500));
    const content = archive.subarray(offset + 512, offset + 512 + size);
    if (type === "x") longName = paxPath(content);
    else if (type === "L") longName = text(content);
    else {
      if (type === "0" || type === "")
        entries.set(longName ?? (prefix ? `${prefix}/${name}` : name), content);
      longName = undefined;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
};

/** Runs git in a checkout; an absolute path, so the test setup does not depend on PATH. */
const git = (directory: string, ...arguments_: string[]): string =>
  execFileSync("/usr/bin/git", ["-C", directory, ...arguments_], {
    encoding: "utf8",
  }).trim();

/** The commit a checkout is at; a checkout with changes to tracked or new files is refused. */
const checkoutRevision = (directory: string): string => {
  const changes = git(directory, "status", "--porcelain");
  if (changes)
    throw new Error(
      `${LOCAL_GUIDE} names ${directory}, a grove-fhir checkout with uncommitted changes`,
    );
  return git(directory, "rev-parse", "HEAD");
};

/** The revision a directory holds the guide of: an unpacked release or a checkout. */
const directoryRevision = (directory: string): string | undefined => {
  const index = join(directory, "machine-contract-index.json");
  if (existsSync(index)) {
    const { sourceRevision } = JSON.parse(readFileSync(index, "utf8")) as {
      sourceRevision?: string;
    };
    return sourceRevision;
  }
  return existsSync(join(directory, ".git")) ?
      checkoutRevision(directory)
    : undefined;
};

/** Downloads the pinned release asset, trying three times before it gives up. */
const download = async (url: string): Promise<Buffer> => {
  let failure: unknown;
  for (const delay of [0, 2_000, 5_000]) {
    await sleep(delay);
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(60_000),
      });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      failure = new Error(`status ${String(response.status)}`);
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(
    `Downloading ${url} into ${cacheDirectory()} failed: ${String(failure)}. ` +
      `For an offline run, set ${LOCAL_GUIDE} to the downloaded archive, the unpacked archive, ` +
      `or a grove-fhir checkout at ${pin.revision}.`,
  );
};

/** Unpacks the archive into the cache, so concurrent first runs never share a directory. */
const unpack = (archive: Buffer) => {
  const directory = cacheDirectory();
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
    const revision = directoryRevision(partial);
    if (revision !== pin.revision)
      throw new Error(
        `${pin.asset} is from revision ${String(revision)}, the pin names ${pin.revision}`,
      );
    renameSync(partial, directory);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    // Another run unpacked the same release first.
    if (!existsSync(directory)) throw error;
  }
};

/**
 * Provides the pinned grove-fhir release, so the tests read the guide's own case files: from the
 * local copy that {@link LOCAL_GUIDE} names, from the cache, or downloaded once into the cache.
 */
export const setup = async () => {
  const local = localGuide();
  if (local && !existsSync(local))
    throw new Error(
      `${LOCAL_GUIDE} names ${local}, which does not exist. Name the release archive ${pin.asset}, the unpacked archive, or a grove-fhir checkout at ${pin.revision}.`,
    );
  if (local && statSync(local).isDirectory()) {
    const revision = directoryRevision(local);
    if (revision !== pin.revision)
      throw new Error(
        `${LOCAL_GUIDE} names ${local}, which holds revision ${String(revision)}; the pin names ${pin.revision}`,
      );
    return;
  }
  if (existsSync(cacheDirectory())) return;
  const url = `https://github.com/${pin.repository}/releases/download/${pin.tag}/${pin.asset}`;
  const archive = local ? readFileSync(local) : await download(url);
  const digest = createHash("sha256").update(archive).digest("hex");
  if (digest !== pin.sha256)
    throw new Error(
      `${local ?? url} has SHA-256 ${digest}, the pin names ${pin.sha256}`,
    );
  unpack(archive);
};
