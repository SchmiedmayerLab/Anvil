//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { ELEMENT_ORDER } from "../fhir/constants";
import type { Questionnaire } from "../fhir/types";
import { isObject, preservesDecimal } from "../json";
import { type SourceNode, readDocument } from "../json/reader";

/** Decode an object-editor input only when every number survives JavaScript serialization. */
export const parseJsonForObjectEdit = (text: string): unknown => {
  const value: unknown = JSON.parse(text);
  const check = (node: SourceNode): void => {
    if (node.kind === "array") node.elements.forEach(check);
    else if (node.kind === "object")
      node.members.forEach((member) => check(member.node));
    else if (
      typeof node.value === "number" &&
      !preservesDecimal(text.slice(node.start, node.end), node.value)
    ) {
      throw new TypeError(
        "This number would lose precision. Enter it in the full JSON panel.",
      );
    }
  };
  check(readDocument(text));
  return value;
};

export type ImportResult =
  | {
      ok: true;
      questionnaires: Questionnaire[];
      texts: string[];
      source: "Questionnaire" | "Bundle";
    }
  | { ok: false; error: string };

/** Line and column (1-based) of a character offset in a string. */
const lineCol = (
  text: string,
  offset: number,
): { line: number; column: number } => {
  const before = text.slice(0, offset);
  const lines = before.split("\n");
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
};

/** Turn a `JSON.parse` error into a message with a line and column, where the engine gives one. */
const describeJsonError = (text: string, err: unknown): string => {
  const message = err instanceof Error ? err.message : String(err);
  const pos = /position (\d+)/.exec(message);
  if (pos) {
    const { line, column } = lineCol(text, Number(pos[1]));
    return `Invalid JSON at line ${line}, column ${column}: ${message}`;
  }
  return `Invalid JSON: ${message}`;
};

const checkList = (value: unknown, path: string): string | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return `${path} must be an array`;
  const bad = value.findIndex((entry) => !isObject(entry));
  return bad >= 0 ? `${path}[${bad}] must be an object` : undefined;
};

const checkText = (value: unknown, path: string): string | undefined =>
  value === undefined || typeof value === "string" ?
    undefined
  : `${path} must be a string`;

/** Elements the editor iterates over or displays, and that therefore must have the right JSON shape. */
const ITEM_LISTS = [
  "extension",
  "modifierExtension",
  "code",
  "enableWhen",
  "answerOption",
  "initial",
] as const;
const ITEM_TEXTS = ["linkId", "text", "prefix", "type"] as const;
const ROOT_LISTS = [
  "contained",
  "extension",
  "modifierExtension",
  "code",
] as const;
const ROOT_TEXTS = ["id", "url", "version", "name", "title"] as const;

/**
 * Why the editor cannot open a Questionnaire item as it is (wrong JSON shapes
 * that would lose data or break the UI), or undefined when it can. Problems
 * that are merely invalid FHIR are left to `validateQuestionnaire`.
 */
export const describeItemShapeProblem = (
  item: unknown,
  path: string,
  withChildren = true,
): string | undefined => {
  if (!isObject(item)) return `${path} must be an object`;
  for (const key of ITEM_LISTS) {
    const problem = checkList(item[key], `${path}.${key}`);
    if (problem) return problem;
  }
  for (const key of ITEM_TEXTS) {
    const problem = checkText(item[key], `${path}.${key}`);
    if (problem) return problem;
  }
  if (!withChildren) return undefined;
  const childProblem = checkList(item.item, `${path}.item`);
  if (childProblem) return childProblem;
  for (
    let i = 0;
    i < ((item.item as unknown[] | undefined)?.length ?? 0);
    i++
  ) {
    const nested = describeItemShapeProblem(
      (item.item as unknown[])[i],
      `${path}.item[${i}]`,
    );
    if (nested) return nested;
  }
  return undefined;
};

/** Like `describeItemShapeProblem`, for the whole Questionnaire (or only its root when `withItems` is false). */
export const describeShapeProblem = (
  value: unknown,
  where = "Questionnaire",
  withItems = true,
): string | undefined => {
  if (!isObject(value)) return `${where} is not a JSON object`;
  if (value.resourceType !== "Questionnaire") {
    const { resourceType } = value;
    const stated =
      typeof resourceType === "string" ? resourceType : (
        JSON.stringify(resourceType)
      );
    return `${where} has resourceType "${stated}", expected "Questionnaire"`;
  }
  for (const key of ROOT_LISTS) {
    const problem = checkList(value[key], `${where}.${key}`);
    if (problem) return problem;
  }
  for (const key of ROOT_TEXTS) {
    const problem = checkText(value[key], `${where}.${key}`);
    if (problem) return problem;
  }
  if (value.subjectType !== undefined && !Array.isArray(value.subjectType))
    return `${where}.subjectType must be an array`;
  if (!withItems) return undefined;
  const listProblem = checkList(value.item, `${where}.item`);
  if (listProblem) return listProblem;
  const items = (value.item as unknown[] | undefined) ?? [];
  for (let i = 0; i < items.length; i++) {
    const problem = describeItemShapeProblem(items[i], `${where}.item[${i}]`);
    if (problem) return problem;
  }
  return undefined;
};

const checkQuestionnaire = (
  value: unknown,
  where: string,
): string | undefined => {
  const problem = describeShapeProblem(value, where);
  return problem ? `The editor cannot open this file: ${problem}` : undefined;
};

/** The Questionnaires in a Bundle's entries. */
const parseBundle = (
  bundle: Record<string, unknown>,
  text: string,
  source: SourceNode,
): ImportResult => {
  const sourceEntries =
    source.kind === "object" ? source.members.get("entry")?.node : undefined;
  const entries: unknown[] = Array.isArray(bundle.entry) ? bundle.entry : [];
  const questionnaires: Questionnaire[] = [];
  const texts: string[] = [];
  for (const [i, entry] of entries.entries()) {
    const resource = isObject(entry) ? entry.resource : undefined;
    if (!isObject(resource) || resource.resourceType !== "Questionnaire")
      continue;
    const problem = checkQuestionnaire(resource, `Bundle.entry[${i}].resource`);
    if (problem) return { ok: false, error: problem };
    const sourceEntry =
      sourceEntries?.kind === "array" ? sourceEntries.elements[i] : undefined;
    const span =
      sourceEntry?.kind === "object" ?
        sourceEntry.members.get("resource")?.node
      : undefined;
    if (!span)
      return {
        ok: false,
        error: `Could not locate Bundle.entry[${i}].resource in the JSON source.`,
      };
    questionnaires.push(resource as unknown as Questionnaire);
    texts.push(text.slice(span.start, span.end));
  }
  if (questionnaires.length === 0) {
    return {
      ok: false,
      error: "The Bundle does not contain any Questionnaire resources.",
    };
  }
  return { ok: true, questionnaires, texts, source: "Bundle" };
};

/**
 * Parse JSON text into one or more Questionnaires. Accepts a Questionnaire
 * resource or a Bundle that contains Questionnaire entries. The result is
 * not validated beyond what the editor needs to load it; run
 * `validateQuestionnaire` for that.
 */
export const parseQuestionnaireJson = (text: string): ImportResult => {
  if (!text.trim()) return { ok: false, error: "The input is empty." };
  let json: unknown;
  try {
    json = JSON.parse(text);
    if (!isObject(json))
      return { ok: false, error: "Expected a JSON object (a FHIR resource)." };
    const source = readDocument(text);
    if (json.resourceType === "Bundle") return parseBundle(json, text, source);
  } catch (error) {
    return { ok: false, error: describeJsonError(text, error) };
  }

  const problem = checkQuestionnaire(json, "Questionnaire");
  if (problem) return { ok: false, error: problem };
  return {
    ok: true,
    questionnaires: [json as unknown as Questionnaire],
    texts: [text],
    source: "Questionnaire",
  };
};

type OrderKey = keyof typeof ELEMENT_ORDER;

/** Sort an object's keys by a FHIR element order; `[x]` prefixes match `valueFoo` etc. Unknown keys keep their order at the end. */
const orderKeys = (
  obj: Record<string, unknown>,
  order: readonly string[],
): Record<string, unknown> => {
  const rank = (key: string): number => {
    const base = key.startsWith("_") ? key.slice(1) : key;
    let i = order.indexOf(base);
    if (i < 0) {
      i = order.findIndex(
        (o) =>
          (o === "value" || o === "answer") &&
          base.startsWith(o) &&
          /[A-Z]/.test(base[o.length] ?? ""),
      );
    }
    if (i < 0) return Number.MAX_SAFE_INTEGER;
    // `_foo` (primitive extensions) sorts right after `foo`.
    return i * 2 + (key.startsWith("_") ? 1 : 0);
  };
  const keys = Object.keys(obj);
  const sorted = keys
    .map((key, position) => ({ key, position, rank: rank(key) }))
    .sort((a, b) => a.rank - b.rank || a.position - b.position);
  return Object.fromEntries(sorted.map(({ key }) => [key, obj[key]]));
};

/**
 * Remove properties FHIR JSON does not allow to be empty: `undefined`, `null`,
 * `""`, `[]` and `{}`. Array elements are never removed (that would misalign
 * `_primitive` extension arrays); objects inside arrays are pruned recursively.
 */
export const pruneEmpty = <T>(value: T): T => {
  if (Array.isArray(value))
    return value.map((v: unknown) => pruneEmpty(v)) as T;
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const pruned = pruneEmpty(v);
    if (pruned === undefined || pruned === null || pruned === "") continue;
    if (Array.isArray(pruned) && pruned.length === 0) continue;
    if (isObject(pruned) && Object.keys(pruned).length === 0) continue;
    Object.defineProperty(out, k, {
      value: pruned,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out as T;
};

const canonicalizeExtensions = (list: unknown): unknown => {
  if (!Array.isArray(list)) return list;
  return list.map((ext: unknown) => {
    if (!isObject(ext)) return ext;
    const ordered = orderKeys(ext, ELEMENT_ORDER.Extension);
    if (ordered.extension)
      ordered.extension = canonicalizeExtensions(ordered.extension);
    return ordered;
  });
};

const canonicalizeElement = (
  obj: Record<string, unknown>,
  kind: OrderKey,
): Record<string, unknown> => {
  const out = orderKeys(obj, ELEMENT_ORDER[kind]);
  if (out.extension) out.extension = canonicalizeExtensions(out.extension);
  if (out.modifierExtension)
    out.modifierExtension = canonicalizeExtensions(out.modifierExtension);
  return out;
};

const canonicalizeItem = (
  item: Record<string, unknown>,
): Record<string, unknown> => {
  const out = canonicalizeElement(item, "item");
  const mapList = (key: string, kind: OrderKey) => {
    const list = out[key];
    if (Array.isArray(list))
      out[key] = list.map((x: unknown) =>
        isObject(x) ? canonicalizeElement(x, kind) : x,
      );
  };
  mapList("enableWhen", "enableWhen");
  mapList("answerOption", "answerOption");
  mapList("initial", "initial");
  if (Array.isArray(out.item))
    out.item = out.item.map((x: unknown) =>
      isObject(x) ? canonicalizeItem(x) : x,
    );
  return out;
};

const canonicalizeValueSet = (
  vs: Record<string, unknown>,
): Record<string, unknown> => {
  const out = canonicalizeElement(vs, "ValueSet");
  if (!isObject(out.compose)) return out;
  const compose = canonicalizeElement(out.compose, "ValueSetCompose");
  for (const key of ["include", "exclude"] as const) {
    if (!Array.isArray(compose[key])) continue;
    compose[key] = compose[key].map((inc: unknown) => {
      if (!isObject(inc)) return inc;
      const include = canonicalizeElement(inc, "ValueSetInclude");
      if (Array.isArray(include.concept))
        include.concept = include.concept.map((c: unknown) =>
          isObject(c) ? canonicalizeElement(c, "ValueSetConcept") : c,
        );
      return include;
    });
  }
  out.compose = compose;
  return out;
};

/** Reorder keys into FHIR element order throughout a Questionnaire. Values are untouched. */
export const canonicalizeQuestionnaire = (q: Questionnaire): Questionnaire => {
  const out = canonicalizeElement(q, "Questionnaire");
  if (Array.isArray(out.contained)) {
    out.contained = out.contained.map((r: unknown) =>
      isObject(r) && r.resourceType === "ValueSet" ?
        canonicalizeValueSet(r)
      : r,
    );
  }
  if (Array.isArray(out.item))
    out.item = out.item.map((x: unknown) =>
      isObject(x) ? canonicalizeItem(x) : x,
    );
  return out as unknown as Questionnaire;
};

export interface SerializeOptions {
  /** Indentation; `0` gives compact output. Default 2. */
  indent?: number;
  /** Drop empty strings, arrays and objects. Default false. */
  prune?: boolean;
  /** Reorder keys into FHIR element order. Default true. */
  canonicalize?: boolean;
}

/** Prepare a Questionnaire for export using the selected formatting options. */
export const prepareForExport = (
  q: Questionnaire,
  options: SerializeOptions = {},
): Questionnaire => {
  let out = q;
  if (options.prune) out = pruneEmpty(out);
  if (options.canonicalize ?? true) out = canonicalizeQuestionnaire(out);
  return out;
};

export const serializeQuestionnaire = (
  q: Questionnaire,
  options: SerializeOptions = {},
): string => {
  const indent = options.indent ?? 2;
  return `${JSON.stringify(prepareForExport(q, options), null, indent || undefined)}\n`;
};

/** A filesystem-friendly file name for a questionnaire, e.g. `patient-intake.json`. */
export const suggestFileName = (q: Questionnaire): string => {
  // The first of these that is not empty.
  const base = [q.name, q.id, q.title].find((text) => text) ?? "questionnaire";
  const slug = base
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-") // leaves no two dashes in a row
    .replace(/^-|-$/g, "");
  return `${slug || "questionnaire"}.json`;
};
