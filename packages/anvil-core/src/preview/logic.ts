//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { EditorItem, ItemData } from "../document/model";
import { walkItems } from "../document/tree";
import type { QuestionnaireEnableWhen } from "../fhir/types";
import { choiceKeys, getChoice, valuesEqual } from "../fhir/values";
import { isObject } from "../json";
import type { PreviewAnswer } from "../plugins/types";

/** Preview answers by linkId. */
export type AnswerMap = ReadonlyMap<string, PreviewAnswer[]>;

/** Answers an item starts with: its `initial` values, or its initially selected options. */
export const initialAnswers = (item: ItemData): PreviewAnswer[] => {
  // Imported JSON: the lists are not guaranteed to be arrays of objects.
  const fromOptions = (
    Array.isArray(item.answerOption) ?
      item.answerOption
    : [])
    .filter((o) => isObject(o) && o.initialSelected === true)
    .map((o) => getChoice(o, "value"))
    .filter((v): v is NonNullable<typeof v> => v !== undefined)
    .map(({ type, value }) => ({ type, value }));
  if (fromOptions.length > 0) return fromOptions;
  return (Array.isArray(item.initial) ? item.initial : [])
    .map((i) => getChoice(i, "value"))
    .filter((v): v is NonNullable<typeof v> => v !== undefined)
    .map(({ type, value }) => ({ type, value }));
};

export const initialAnswerMap = (
  items: readonly EditorItem[],
): Map<string, PreviewAnswer[]> => {
  const map = new Map<string, PreviewAnswer[]>();
  walkItems(items, (item) => {
    const answers = initialAnswers(item.data);
    if (answers.length > 0 && item.data.linkId)
      map.set(item.data.linkId, answers);
  });
  return map;
};

const quantityValue = (value: unknown): number | undefined =>
  isObject<{ value?: number }>(value) ? value.value : undefined;

const compare = (type: string, a: unknown, b: unknown): number | undefined => {
  if (type === "Quantity") {
    const qa = quantityValue(a);
    const qb = quantityValue(b);
    return qa === undefined || qb === undefined ? undefined : qa - qb;
  }
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }
  return undefined;
};

/** Evaluate one enableWhen condition against the current answers (R4 semantics). */
export const evaluateCondition = (
  condition: QuestionnaireEnableWhen,
  answers: AnswerMap,
): boolean => {
  const given = answers.get(condition.question) ?? [];
  const key = choiceKeys(condition, "answer")[0];
  if (condition.operator === "exists") {
    return given.length > 0 === (condition.answerBoolean ?? true);
  }
  if (!key || given.length === 0) return false;
  const type = key.slice("answer".length);
  const expected = condition[key];
  const equal = (answer: PreviewAnswer) =>
    answer.type === type && valuesEqual(type, answer.value, expected);
  // R4: "=" holds when at least one answer is equal, "!=" when no answer is.
  if (condition.operator === "!=") return !given.some(equal);
  return given.some((answer) => {
    if (condition.operator === "=") return equal(answer);
    if (answer.type !== type) return false;
    const c = compare(type, answer.value, expected);
    if (c === undefined) return false;
    switch (condition.operator) {
      case ">":
        return c > 0;
      case "<":
        return c < 0;
      case ">=":
        return c >= 0;
      case "<=":
        return c <= 0;
      default:
        return false;
    }
  });
};

export const isItemEnabled = (item: ItemData, answers: AnswerMap): boolean => {
  const conditions =
    Array.isArray(item.enableWhen) ?
      item.enableWhen.filter((c) => isObject<QuestionnaireEnableWhen>(c))
    : [];
  if (conditions.length === 0) return true;
  const results = conditions.map((c) => evaluateCondition(c, answers));
  return item.enableBehavior === "any" ?
      results.some(Boolean)
    : results.every(Boolean);
};

/**
 * Which items are enabled. Answers of disabled items (or items inside
 * disabled groups) do not count, which can disable further items, so this
 * iterates until nothing changes.
 */
export const computeEnabled = (
  items: readonly EditorItem[],
  answers: AnswerMap,
): Set<string> => {
  let enabled = new Set<string>();
  walkItems(items, (item) => {
    enabled.add(item.uid);
  });
  for (let round = 0; round < 20; round++) {
    const visible = new Map<string, PreviewAnswer[]>();
    const next = new Set<string>();
    walkItems(items, (item) => {
      if (!enabled.has(item.uid)) return false;
      const linkId = item.data.linkId;
      const a = linkId ? answers.get(linkId) : undefined;
      if (linkId && a) visible.set(linkId, a);
      return undefined;
    });
    walkItems(items, (item) => {
      if (!isItemEnabled(item.data, visible)) return false;
      next.add(item.uid);
      return undefined;
    });
    const same =
      next.size === enabled.size && [...next].every((u) => enabled.has(u));
    enabled = next;
    if (same) break;
  }
  return enabled;
};
