//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * ValueSets contained in a Questionnaire: answer lists defined once inside the
 * questionnaire and referenced from items as `#id` (answerValueSet, or
 * extensions such as questionnaire-unitValueSet).
 */
import { isObject, objectsOf } from "../json";
import type { Coding } from "./types";

export interface ValueSetConcept {
  code?: string;
  display?: string;
  [key: string]: unknown;
}

export interface ValueSetInclude {
  system?: string;
  version?: string;
  concept?: ValueSetConcept[];
  filter?: unknown[];
  valueSet?: string[];
  [key: string]: unknown;
}

export interface ValueSetExpansionEntry {
  system?: string;
  code?: string;
  display?: string;
  contains?: ValueSetExpansionEntry[];
  [key: string]: unknown;
}

export interface ValueSet {
  resourceType: "ValueSet";
  id?: string;
  url?: string;
  name?: string;
  title?: string;
  status?: string;
  description?: string;
  compose?: {
    include?: ValueSetInclude[];
    exclude?: ValueSetInclude[];
    [key: string]: unknown;
  };
  expansion?: { contains?: ValueSetExpansionEntry[]; [key: string]: unknown };
  [key: string]: unknown;
}

export const VALUE_SET_STATUSES = [
  "draft",
  "active",
  "retired",
  "unknown",
] as const;

export { objectsOf } from "../json";

export const isValueSet = (resource: unknown): resource is ValueSet =>
  isObject(resource) && resource.resourceType === "ValueSet";

/** `#id`: a reference to a resource contained in the same questionnaire. */
export const isLocalReference = (ref: unknown): ref is string =>
  typeof ref === "string" && ref.length > 1 && ref.startsWith("#");

export const localReference = (id: string): string => `#${id}`;

/** The contained ValueSets, with their index in `contained`. */
export const containedValueSets = (root: {
  contained?: unknown;
}): Array<{ index: number; valueSet: ValueSet }> => {
  const list = Array.isArray(root.contained) ? root.contained : [];
  return list.flatMap((r, index) =>
    isValueSet(r) ? [{ index, valueSet: r }] : [],
  );
};

/** The contained resource a `#id` reference points at. */
export const resolveContained = (
  root: { contained?: unknown },
  ref: unknown,
): { index: number; resource: Record<string, unknown> } | undefined => {
  if (!isLocalReference(ref) || !Array.isArray(root.contained))
    return undefined;
  const id = ref.slice(1);
  const index = root.contained.findIndex((r) => isObject(r) && r.id === id);
  return index < 0 ? undefined : (
      { index, resource: root.contained[index] as Record<string, unknown> }
    );
};

/**
 * The contained ValueSet a reference names: `#id`, or its canonical `url` with an optional
 * `|version`.
 */
export const resolveValueSet = (
  root: { contained?: unknown },
  ref: unknown,
): ValueSet | undefined => {
  if (isLocalReference(ref)) {
    const resource = resolveContained(root, ref)?.resource;
    return isValueSet(resource) ? resource : undefined;
  }
  return canonicalValueSets(root, ref)[0];
};

/**
 * The contained ValueSets a canonical `url` with an optional `|version` names, in order; an
 * empty version names every version. The first is the one it resolves to.
 */
export const canonicalValueSets = (
  root: { contained?: unknown },
  ref: unknown,
): ValueSet[] => {
  if (typeof ref !== "string") return [];
  const [url = "", version = ""] = ref.split(/\|(.*)/s);
  if (!url) return [];
  return containedValueSets(root)
    .filter(
      ({ valueSet }) =>
        valueSet.url === url && (!version || valueSet.version === version),
    )
    .map(({ valueSet }) => valueSet);
};

const codingOf = (
  { code, display, _display }: ValueSetConcept,
  system: unknown,
): Coding[] =>
  typeof code === "string" && code ?
    [
      {
        ...(typeof system === "string" && system ? { system } : {}),
        code,
        ...(typeof display === "string" && display ? { display } : {}),
        ...(isObject(_display) ? { _display } : {}),
      },
    ]
  : [];

/** Every entry of an expansion's `contains` lists in document order, nested levels included, as the JSON holds it. */
export const expansionEntries = ({ expansion }: ValueSet): unknown[] => {
  const listed = (contains: unknown): unknown[] =>
    Array.isArray(contains) ? contains : [];
  const entries: unknown[] = [];
  // Without recursion, so imported JSON of any depth can be read.
  const open = listed(expansion?.contains).toReversed();
  while (open.length > 0) {
    const entry = open.pop();
    entries.push(entry);
    if (isObject<ValueSetExpansionEntry>(entry))
      for (const nested of listed(entry.contains).toReversed())
        open.push(nested);
  }
  return entries;
};

/** The codes of a value set's `compose.include` concepts, each with its include's system. */
export const composeCodings = ({ compose }: ValueSet): Coding[] =>
  objectsOf<ValueSetInclude>(compose?.include).flatMap(({ system, concept }) =>
    objectsOf<ValueSetConcept>(concept).flatMap((entry) =>
      codingOf(entry, system),
    ),
  );

/**
 * The codes a value set offers, with the translations of their displays: those of its
 * `expansion`, nested levels included, when it lists any, otherwise those of its `compose`.
 */
export const valueSetCodings = (vs: ValueSet): Coding[] =>
  isObject(vs.expansion) && objectsOf(vs.expansion.contains).length > 0 ?
    objectsOf<ValueSetExpansionEntry>(expansionEntries(vs)).flatMap((entry) =>
      codingOf(entry, entry.system),
    )
  : composeCodings(vs);

/** A name for a value set in pickers: its title, else its id. */
export const valueSetLabel = (vs: ValueSet): string =>
  [vs.title, vs.name, vs.id].find(
    (text): text is string => typeof text === "string" && text !== "",
  ) ?? "Untitled value set";

/**
 * Keys whose string values can be a reference to a contained resource: an item's
 * answerValueSet, canonical extension values (e.g. questionnaire-unitValueSet),
 * `Reference.reference`, and a value set's `compose.include.valueSet` list.
 * Free text such as a prefix "#1" is never a reference.
 */
export const LOCAL_REFERENCE_KEYS: ReadonlySet<string> = new Set([
  "answerValueSet",
  "valueCanonical",
  "reference",
  "valueSet",
]);

/** Every `#id` reference in `value` (see LOCAL_REFERENCE_KEYS), skipping the given top-level keys. */
export const findLocalReferences = (
  value: unknown,
  path: string,
  skip: readonly string[] = [],
): Array<{ ref: string; path: string }> => {
  const out: Array<{ ref: string; path: string }> = [];
  const visit = (v: unknown, p: string, top: boolean) => {
    if (Array.isArray(v)) v.forEach((x, i) => visit(x, `${p}[${i}]`, false));
    else if (isObject(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (top && skip.includes(k)) continue;
        if (LOCAL_REFERENCE_KEYS.has(k) && isLocalReference(x))
          out.push({ ref: x, path: `${p}.${k}` });
        else if (
          LOCAL_REFERENCE_KEYS.has(k) &&
          Array.isArray(x) &&
          x.some(isLocalReference)
        ) {
          // A list of canonicals, e.g. a value set's compose.include.valueSet.
          x.forEach((r, i) => {
            if (isLocalReference(r))
              out.push({ ref: r, path: `${p}.${k}[${i}]` });
          });
        } else visit(x, `${p}.${k}`, false);
      }
    }
  };
  visit(value, path, true);
  return out;
};

/** Replace every `from` reference (see LOCAL_REFERENCE_KEYS) in `value` with `to`, in place. Returns how many changed. */
export const replaceLocalReferences = (
  value: unknown,
  from: string,
  to: string,
  skip: readonly string[] = [],
): number => {
  let count = 0;
  const visit = (v: unknown, top: boolean) => {
    if (Array.isArray(v)) v.forEach((x) => visit(x, false));
    else if (isObject(v)) {
      for (const k of Object.keys(v)) {
        if (top && skip.includes(k)) continue;
        const x = v[k];
        if (LOCAL_REFERENCE_KEYS.has(k) && x === from) {
          v[k] = to;
          count += 1;
        } else if (
          LOCAL_REFERENCE_KEYS.has(k) &&
          Array.isArray(x) &&
          x.includes(from)
        ) {
          x.forEach((r, i) => {
            if (r === from) {
              x[i] = to;
              count += 1;
            }
          });
        } else visit(x, false);
      }
    }
  };
  visit(value, true);
  return count;
};
