//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { Coding } from '../fhir/types';
import {
  findLocalReferences,
  localReference,
  replaceLocalReferences,
  type ValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
} from '../fhir/valueSets';
import { convertStringOptionsToCodes, type CodeConversion } from './codes';
import type { EditorDocument, EditorItem, ItemData, RootData } from './model';
import { findItem, walkItems } from './tree';
import { isObject } from '../json';

/** Items whose own data refers to the contained resource `id` (answerValueSet, unitValueSet, …). */
export function itemsReferencing(doc: EditorDocument, id: string): EditorItem[] {
  const ref = localReference(id);
  const out: EditorItem[] = [];
  walkItems(doc.items, (item) => {
    if (findLocalReferences(item.data, '').some((r) => r.ref === ref)) out.push(item);
  });
  return out;
}

/** Point every reference to the contained resource `from` at `to`. Returns how many changed. */
export function renameContainedReferences(doc: EditorDocument, from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const a = localReference(from);
  const b = localReference(to);
  // Includes references from other contained resources, e.g. a value set that includes this one.
  let count = replaceLocalReferences(doc.data, a, b);
  walkItems(doc.items, (item) => void (count += replaceLocalReferences(item.data, a, b)));
  return count;
}

/** `base` made into a valid FHIR id. */
function toFhirId(base: string): string {
  const id = trimDashes(base.replace(/[^A-Za-z0-9\-.]+/g, '-')).slice(0, 60);
  return id || 'value-set';
}

/** `value` without leading or trailing `-`. A loop, because `/^-+|-+$/g` takes quadratic time on long runs of `-`. */
function trimDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '-') start += 1;
  while (end > start && value[end - 1] === '-') end -= 1;
  return value.slice(start, end);
}

/** An id no contained resource uses yet: `base`, `base-2`, … */
export function uniqueContainedId(root: RootData, base: string): string {
  const taken = new Set(
    (Array.isArray(root.contained) ? root.contained : []).map((r) => (r && typeof r === 'object' ? r.id : undefined)),
  );
  const start = toFhirId(base);
  let id = start;
  for (let n = 2; taken.has(id); n += 1) id = `${start}-${n}`;
  return id;
}

/** Add an empty contained ValueSet and return its id. Mutates `doc`, so call it inside `store.update`. */
export function addValueSet(doc: EditorDocument, base = 'value-set'): string {
  const id = uniqueContainedId(doc.data, base);
  const valueSet: ValueSet = {
    resourceType: 'ValueSet',
    id,
    status: 'active',
    compose: { include: [{ system: '', concept: [] }] },
  };
  (doc.data.contained ??= []).push(valueSet);
  return id;
}

/** Remove a contained resource. References to it stay, so validation points them out. */
export function removeContained(doc: EditorDocument, index: number): void {
  if (!Array.isArray(doc.data.contained)) return;
  doc.data.contained.splice(index, 1);
  if (doc.data.contained.length === 0) delete doc.data.contained;
}

/**
 * Whether the item's answer options can move into a shared value set: a choice
 * question without an answer value set whose options are all codes or text.
 */
export function canMoveOptionsToValueSet(item: ItemData): boolean {
  if (item.type !== 'choice' && item.type !== 'open-choice') return false;
  if (item.answerValueSet !== undefined || !Array.isArray(item.answerOption) || item.answerOption.length === 0)
    return false;
  return item.answerOption.every((o) => isObject(o) && (isObject(o.valueCoding) || typeof o.valueString === 'string'));
}

export interface ValueSetMove {
  /** Id of the new contained value set; the item now refers to it as `#id`. */
  id: string;
  options: number;
  /** What converting text options to codes first changed. */
  conversion: CodeConversion;
}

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
export function moveOptionsToValueSet(doc: EditorDocument, uid: string): ValueSetMove | undefined {
  const item = findItem(doc, uid)?.item;
  if (!item || !canMoveOptionsToValueSet(item.data)) return undefined;
  const conversion = convertStringOptionsToCodes(doc, uid);
  const data = item.data;
  const options = data.answerOption ?? [];

  const includes: ValueSetInclude[] = [];
  const initial: Coding[] = [];
  for (const option of options) {
    const coding = (option.valueCoding ?? {}) as Coding;
    let include = includes.find((inc) => inc.system === coding.system && inc.version === coding.version);
    if (!include) {
      include = {
        ...(coding.system ? { system: coding.system } : {}),
        ...(coding.version ? { version: coding.version } : {}),
        concept: [],
      };
      includes.push(include);
    }
    // Keep everything a concept can hold: the option's id and (modifier) extensions, the
    // coding's own extensions, and extensions on its code and display. Only Coding.userSelected
    // has no place in a value set.
    const c = coding as Coding & Record<string, unknown>;
    const extension = [
      ...(Array.isArray(option.extension) ? option.extension : []),
      ...(Array.isArray(c.extension) ? c.extension : []),
    ];
    const concept: ValueSetConcept = {
      ...(option.id !== undefined ? { id: option.id } : c.id !== undefined ? { id: c.id } : {}),
      ...(extension.length > 0 ? { extension } : {}),
      ...(Array.isArray(option.modifierExtension) && option.modifierExtension.length > 0
        ? { modifierExtension: option.modifierExtension }
        : {}),
      ...(coding.code !== undefined ? { code: coding.code } : {}),
      ...(c._code !== undefined ? { _code: c._code } : {}),
      ...(coding.display !== undefined ? { display: coding.display } : {}),
      ...(c._display !== undefined ? { _display: c._display } : {}),
    };
    include.concept!.push(concept);
    if (option.initialSelected === true) initial.push({ ...coding });
  }

  const id = uniqueContainedId(doc.data, data.linkId || 'answers');
  const valueSet: ValueSet = {
    resourceType: 'ValueSet',
    id,
    ...(typeof data.text === 'string' && data.text ? { title: data.text } : {}),
    status: 'active',
    compose: { include: includes },
  };
  (doc.data.contained ??= []).push(valueSet);
  delete data.answerOption;
  data.answerValueSet = localReference(id);
  if (initial.length > 0) data.initial = [...(data.initial ?? []), ...initial.map((c) => ({ valueCoding: c }))];
  return { id, options: options.length, conversion };
}
