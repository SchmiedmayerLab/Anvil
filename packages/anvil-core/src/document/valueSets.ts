//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { carriesExtension } from "../fhir/extensions";
import type {
  Coding,
  Extension,
  QuestionnaireAnswerOption,
} from "../fhir/types";
import {
  findLocalReferences,
  localReference,
  replaceLocalReferences,
  resolveValueSet,
  type ValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
} from "../fhir/valueSets";
import { isObject, objectsOf } from "../json";
import { copyJsonValue } from "../json/source";
import { STANDARD_EXTENSIONS } from "../standard/extensions";
import { convertStringOptionsToCodes, type CodeConversion } from "./codes";
import type { EditorDocument, EditorItem, ItemData, RootData } from "./model";
import { findItem, walkItems } from "./tree";

/**
 * Items whose own data refers to the contained resource `id` (answerValueSet, unitValueSet, …),
 * also by an answerValueSet canonical that names it.
 */
export const itemsReferencing = (
  doc: EditorDocument,
  id: string,
): EditorItem[] => {
  const ref = localReference(id);
  const target = resolveValueSet(doc.root, ref);
  const out: EditorItem[] = [];
  walkItems(doc.items, (item) => {
    if (
      findLocalReferences(item.data, "").some((r) => r.ref === ref) ||
      (target !== undefined &&
        resolveValueSet(doc.root, item.data.answerValueSet) === target)
    )
      out.push(item);
  });
  return out;
};

/** Point every reference to the contained resource `from` at `to`. Returns how many changed. */
export const renameContainedReferences = (
  doc: EditorDocument,
  from: string,
  to: string,
): number => {
  if (!from || !to || from === to) return 0;
  const a = localReference(from);
  const b = localReference(to);
  // Includes references from other contained resources, e.g. a value set that includes this one.
  let count = replaceLocalReferences(doc.root, a, b);
  walkItems(doc.items, (item) => {
    count += replaceLocalReferences(item.data, a, b);
  });
  return count;
};

/** `text` without leading and trailing dashes. */
const trimDashes = (text: string): string => {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === "-") start += 1;
  while (end > start && text[end - 1] === "-") end -= 1;
  return text.slice(start, end);
};

/** `base` made into a valid FHIR id. */
const toFhirId = (base: string): string => {
  const id = trimDashes(base.replace(/[^A-Za-z0-9\-.]+/g, "-")).slice(0, 60);
  return id || "value-set";
};

/** An id no contained resource uses yet: `base`, `base-2`, … */
export const uniqueContainedId = (root: RootData, base: string): string => {
  const taken = new Set(
    objectsOf<{ id?: unknown }>(root.contained).map((r) => r.id),
  );
  const start = toFhirId(base);
  let id = start;
  let n = 2;
  while (taken.has(id)) {
    id = `${start}-${n}`;
    n += 1;
  }
  return id;
};

/** Add an empty contained ValueSet and return its id. Mutates `doc`, so call it inside `store.update`. */
export const addValueSet = (
  doc: EditorDocument,
  base = "value-set",
): string => {
  const id = uniqueContainedId(doc.root, base);
  const valueSet: ValueSet = {
    resourceType: "ValueSet",
    id,
    status: "active",
    compose: { include: [{ system: "", concept: [] }] },
  };
  doc.root.contained ??= [];
  doc.root.contained.push(valueSet);
  return id;
};

/** Remove a contained resource. References to it stay, so validation points them out. */
export const removeContained = (doc: EditorDocument, index: number): void => {
  if (!Array.isArray(doc.root.contained)) return;
  doc.root.contained.splice(index, 1);
  if (doc.root.contained.length === 0) delete doc.root.contained;
};

/**
 * Whether the item's answer options can move into a shared value set: a choice
 * question without an answer value set whose options are all codes or text.
 */
export const canMoveOptionsToValueSet = (item: ItemData): boolean => {
  if (item.type !== "choice" && item.type !== "open-choice") return false;
  if (
    item.answerValueSet !== undefined ||
    !Array.isArray(item.answerOption) ||
    item.answerOption.length === 0
  )
    return false;
  return item.answerOption.every(
    (option) =>
      isObject(option) &&
      (isObject(option.valueCoding) ||
        typeof option.valueString === "string") &&
      // A value set has no place for the weight of an option or for an exclusive one.
      !carriesExtension(option, STANDARD_EXTENSIONS.itemWeight) &&
      !objectsOf<Extension>(option.extension).some(
        ({ url, valueBoolean }) =>
          url === STANDARD_EXTENSIONS.optionExclusive && valueBoolean === true,
      ),
  );
};

export interface ValueSetMove {
  /** Id of the new contained value set; the item now refers to it as `#id`. */
  id: string;
  options: number;
  /** What converting text options to codes first changed. */
  conversion: CodeConversion;
}

/** A value set include with its concept list, as `moveOptionsToValueSet` builds them. */
type IncludeWithConcepts = ValueSetInclude & { concept: ValueSetConcept[] };

/** The include for the coding's system and version, added to `includes` when it is new. */
const includeFor = (
  includes: IncludeWithConcepts[],
  coding: Coding,
): IncludeWithConcepts => {
  const found = includes.find(
    (inc) => inc.system === coding.system && inc.version === coding.version,
  );
  if (found) return found;
  const include: IncludeWithConcepts = {
    ...(coding.system ? { system: coding.system } : {}),
    ...(coding.version ? { version: coding.version } : {}),
    concept: [],
  };
  includes.push(include);
  return include;
};

/**
 * The concept for an answer option. It keeps everything a concept can hold: the option's id
 * and (modifier) extensions, the coding's own extensions, and extensions on its code and
 * display. Only Coding.userSelected has no place in a value set.
 */
const conceptFromOption = (
  option: QuestionnaireAnswerOption,
  coding: Coding,
): ValueSetConcept => {
  const c = coding;
  const extension = [
    ...(Array.isArray(option.extension) ? option.extension : []),
    ...(Array.isArray(c.extension) ? c.extension : []),
  ];
  const id = option.id ?? c.id;
  const modifierExtension =
    Array.isArray(option.modifierExtension) ? option.modifierExtension : [];
  return {
    ...(id !== undefined ? { id } : {}),
    ...(extension.length > 0 ? { extension } : {}),
    ...(modifierExtension.length > 0 ? { modifierExtension } : {}),
    ...(coding.code !== undefined ? { code: coding.code } : {}),
    ...(c._code !== undefined ? { _code: c._code } : {}),
    ...(coding.display !== undefined ? { display: coding.display } : {}),
    ...(c._display !== undefined ? { _display: c._display } : {}),
  };
};

/**
 * Move a choice item's answer options into a new contained ValueSet that other
 * questions can share, and point the item's answerValueSet at it. Text options
 * become codes first (see convertStringOptionsToCodes). Codes are grouped by
 * system, options' own extensions move to their concept, and initially selected
 * options become the item's initial values. Conditions keep working: the codes
 * do not change.
 *
 * Mutates `doc`, so call it inside `store.update`.
 */
export const moveOptionsToValueSet = (
  doc: EditorDocument,
  uid: string,
): ValueSetMove | undefined => {
  const item = findItem(doc, uid)?.item;
  if (!item || !canMoveOptionsToValueSet(item.data)) return undefined;
  const conversion = convertStringOptionsToCodes(doc, uid);
  const data = item.data;
  const options = data.answerOption ?? [];

  const includes: IncludeWithConcepts[] = [];
  const initial: Coding[] = [];
  for (const option of options) {
    const coding = option.valueCoding ?? {};
    includeFor(includes, coding).concept.push(
      conceptFromOption(option, coding),
    );
    if (option.initialSelected === true) initial.push(copyJsonValue(coding));
  }

  const id = uniqueContainedId(doc.root, data.linkId || "answers");
  const valueSet: ValueSet = {
    resourceType: "ValueSet",
    id,
    ...(typeof data.text === "string" && data.text ? { title: data.text } : {}),
    status: "active",
    compose: { include: includes },
  };
  doc.root.contained ??= [];
  doc.root.contained.push(valueSet);
  delete data.answerOption;
  data.answerValueSet = localReference(id);
  if (initial.length > 0)
    data.initial = [
      ...(data.initial ?? []),
      ...initial.map((c) => ({ valueCoding: c })),
    ];
  return { id, options: options.length, conversion };
};
