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
import {
  archive,
  cacheDirectory,
  LOCAL_GUIDE,
  localGuide,
  pin,
  pinsRelease,
} from "./files";

const text = (block: Buffer) => {
  const end = block.indexOf(0);
  return block.toString("utf8", 0, end < 0 ? block.length : end);
};

/** A record of a pax header, such as `path` or the `comment` a git archive gives its commit. */
const paxRecord = (records: Buffer, key: string): string | undefined => {
  for (let offset = 0; offset < records.length;) {
    const space = records.indexOf(0x20, offset);
    const length = Number(records.toString("utf8", offset, space));
    if (space < 0 || !Number.isInteger(length) || length <= 0) return undefined;
    const record = records.toString("utf8", space + 1, offset + length - 1);
    if (record.startsWith(`${key}=`)) return record.slice(key.length + 1);
    offset += length;
  }
  return undefined;
};

/**
 * The regular files of a tar archive, by path, and the commit a git archive names in its global
 * header. Long names may come from pax or GNU headers.
 */
const files = (
  tar: Buffer,
): { entries: Map<string, Buffer>; commit?: string } => {
  const entries = new Map<string, Buffer>();
  let commit: string | undefined;
  let longName: string | undefined;
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    const name = text(header.subarray(0, 100));
    if (!name) break;
    const size = Number.parseInt(
      text(header.subarray(124, 136)).trim() || "0",
      8,
    );
    const type = text(header.subarray(156, 157));
    const prefix = text(header.subarray(345, 500));
    const content = tar.subarray(offset + 512, offset + 512 + size);
    if (type === "g") commit = paxRecord(content, "comment") ?? commit;
    else if (type === "x") longName = paxRecord(content, "path");
    else if (type === "L") longName = text(content);
    else {
      if (type === "0" || type === "")
        entries.set(longName ?? (prefix ? `${prefix}/${name}` : name), content);
      longName = undefined;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return { entries, commit };
};

/** A source archive's files hold one top-level directory, such as `grove-fhir-<revision>/`. */
const withoutTopDirectory = (entries: Map<string, Buffer>) => {
  const tops = new Set([...entries.keys()].map((path) => path.split("/")[0]));
  const [top] = tops;
  if (tops.size !== 1 || top === undefined) return entries;
  return new Map(
    [...entries].map(([path, content]) => [
      path.slice(top.length + 1),
      content,
    ]),
  );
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

/** The local copies the setup accepts. An unpacked source archive does not name its revision. */
const localCopies = () =>
  [
    archive().name,
    ...(pinsRelease ? ["the unpacked archive"] : []),
    `a grove-fhir checkout at ${pin.revision}`,
  ].join(" or ");

/** Downloads the pinned archive, trying three times before it gives up. */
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
      `For an offline run, set ${LOCAL_GUIDE} to ${localCopies()}.`,
  );
};

/** Unpacks the archive into the cache, so concurrent first runs never share a directory. */
const unpack = (data: Buffer) => {
  const directory = cacheDirectory();
  const { name } = archive();
  mkdirSync(dirname(directory), { recursive: true });
  const partial = mkdtempSync(`${directory}.`);
  try {
    const { entries, commit } = files(gunzipSync(data));
    for (const [path, content] of pinsRelease ? entries : (
      withoutTopDirectory(entries)
    )) {
      const target = join(partial, path);
      const inside = relative(partial, target);
      if (!inside || inside.startsWith("..") || isAbsolute(inside))
        throw new Error(`${name} holds a path outside the archive: ${path}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    // A release names its revision in its index, a source archive in its git header.
    const revision = pinsRelease ? directoryRevision(partial) : commit;
    if (revision !== pin.revision)
      throw new Error(
        `${name} is from revision ${String(revision)}, the pin names ${pin.revision}`,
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
      `${LOCAL_GUIDE} names ${local}, which does not exist. Name ${localCopies()}.`,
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
  const { url } = archive();
  const data = local ? readFileSync(local) : await download(url);
  const digest = createHash("sha256").update(data).digest("hex");
  if (digest !== pin.sha256)
    throw new Error(
      `${local ?? url} has SHA-256 ${digest}, the pin names ${pin.sha256}`,
    );
  unpack(data);
};
