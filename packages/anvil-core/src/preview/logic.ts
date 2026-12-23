//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { EditorItem, ItemData } from "../document/model";
import { walkItems } from "../document/tree";
import { getExtension } from "../fhir/extensions";
import type { QuestionnaireEnableWhen } from "../fhir/types";
import { getChoice } from "../fhir/values";
import { isObject } from "../json";
import type { PreviewAnswer } from "../plugins/types";
import {
  combine,
  compareAnswers,
  expectedAnswer,
  matchesQuestion,
} from "./comparison";
import {
  expandOccurrences,
  nearestOccurrence,
  type PreviewEnablement,
  type PreviewOccurrence,
  type PreviewOccurrenceCondition,
  type PreviewOccurrenceInput,
} from "./occurrences";

/** Preview answers by linkId. */
export type AnswerMap = ReadonlyMap<string, PreviewAnswer[]>;

export interface InitialAnswerEntry {
  answer: PreviewAnswer;
  /** The original `initial` or `answerOption` element. */
  source: object;
}

/** The default answers and their authored elements, in document order. */
export const initialAnswerEntries = (item: ItemData): InitialAnswerEntry[] => {
  const read = (source: unknown): InitialAnswerEntry[] => {
    if (!isObject(source)) return [];
    const value = getChoice(source, "value");
    return value ?
        [{ answer: { type: value.type, value: value.value }, source }]
      : [];
  };
  const selected = (Array.isArray(item.answerOption) ? item.answerOption : [])
    .filter((option) => isObject(option) && option.initialSelected === true)
    .flatMap(read);
  if (selected.length > 0) return selected;
  return (Array.isArray(item.initial) ? item.initial : []).flatMap(read);
};

/** Answers an item starts with: its `initial` values, or its initially selected options. */
export const initialAnswers = (item: ItemData): PreviewAnswer[] =>
  initialAnswerEntries(item).map(({ answer }) => answer);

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

const ENABLE_EXPRESSION =
  "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression";

export const enableExpression = (item: ItemData) =>
  getExtension(item, ENABLE_EXPRESSION);

const conditionsOf = (item: ItemData): unknown[] =>
  Array.isArray(item.enableWhen) ? item.enableWhen : [];

export const invalidBehavior = (behavior: unknown, count: number): boolean =>
  behavior === undefined ? count > 1 : behavior !== "any" && behavior !== "all";

/** The questionnaire that holds the items, for the unit value sets it contains. */
type Container = { contained?: unknown } | undefined;

const conditionSource = (
  condition: QuestionnaireEnableWhen,
  byLinkId: ReadonlyMap<string, EditorItem | null>,
  root: Container,
) => {
  const source = byLinkId.get(condition.question);
  const expected = expectedAnswer(
    condition,
    source ? { item: source.data, root } : undefined,
  );
  return (
      source &&
        expected &&
        matchesQuestion(condition.operator, expected, source.data.type)
    ) ?
      { source, expected }
    : undefined;
};

const indexSource = (
  byLinkId: Map<string, EditorItem | null>,
  item: EditorItem,
) => {
  const { linkId } = item.data;
  if (typeof linkId === "string" && linkId)
    byLinkId.set(linkId, byLinkId.has(linkId) ? null : item);
};

/** Items whose enablement depends on itself through comparable conditions or enclosing items. */
export const cyclicEnablement = (
  items: readonly EditorItem[],
  root?: Container,
): Set<string> => {
  const byLinkId = new Map<string, EditorItem | null>();
  walkItems(items, (item) => {
    indexSource(byLinkId, item);
  });
  const dependencies = new Map<string, string[]>();
  walkItems(items, (item, parent) => {
    const sources = parent ? [parent.uid] : [];
    if (!enableExpression(item.data)) {
      for (const condition of conditionsOf(item.data)) {
        const valid =
          isObject<QuestionnaireEnableWhen>(condition) &&
          conditionSource(condition, byLinkId, root);
        if (valid) sources.push(valid.source.uid);
      }
    }
    dependencies.set(item.uid, sources);
  });

  const cyclic = new Set<string>();
  for (const [uid, sources] of dependencies) {
    const pending = [...sources];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const next = pending.pop();
      if (next === undefined || visited.has(next)) continue;
      if (next === uid) {
        cyclic.add(uid);
        break;
      }
      visited.add(next);
      for (const dependency of dependencies.get(next) ?? [])
        pending.push(dependency);
    }
  }
  return cyclic;
};

/** Evaluate each item occurrence with answers in questionnaire document order. */
export const previewOccurrences = (
  items: readonly EditorItem[],
  input: PreviewOccurrenceInput = {},
): PreviewOccurrence[] => evaluateOccurrences(items, input);

const evaluateOccurrences = (
  items: readonly EditorItem[],
  input: PreviewOccurrenceInput,
  flatAnswers = false,
): PreviewOccurrence[] => {
  const { roots, entries } = expandOccurrences(items, input);
  const cyclic = cyclicEnablement(items, input.root);
  const byLinkId = new Map<string, EditorItem | null>();
  walkItems(items, (item) => {
    indexSource(byLinkId, item);
  });
  const positions = new Map<string, number[]>();
  entries.forEach(({ occurrence }, index) => {
    const uid = occurrence.item.uid;
    const existing = positions.get(uid);
    if (existing) existing.push(index);
    else positions.set(uid, [index]);
  });

  const repeatingPaths = new Set(
    entries
      .filter(({ occurrence }) => occurrence.item.data.repeats === true)
      .map(({ occurrence }) => occurrence.path),
  );
  // `undefined` marks a condition that cannot be evaluated, as in Grove; `{ open: true }` marks
  // one that Grove can evaluate but the flat answer map cannot.
  const rules = entries.map(({ occurrence }, index) =>
    conditionsOf(occurrence.item.data).map((condition) => {
      if (!isObject<QuestionnaireEnableWhen>(condition)) return undefined;
      const rule = conditionSource(condition, byLinkId, input.root);
      if (!rule) return undefined;
      const uid = rule.source.uid;
      const sourceIndex = nearestOccurrence(
        entries,
        index,
        uid,
        positions.get(uid) ?? [],
      );
      const sourceEntry =
        sourceIndex === undefined ? undefined : entries[sourceIndex];
      if (sourceIndex === undefined || !sourceEntry) return undefined;
      const { occurrence: source, activeAnswers } = sourceEntry;
      // The legacy linkId map cannot distinguish answers under repeated containers.
      if (
        flatAnswers &&
        source.instance.length > 0 &&
        source.instance.some(({ path }) => repeatingPaths.has(path))
      )
        return { open: true } as const;
      if (
        flatAnswers &&
        source.item.data.repeats === true &&
        occurrence.instance.some(({ path }) => path === source.path)
      )
        return { open: true } as const;
      return {
        source,
        sourceIndex,
        activeAnswers,
        withoutAnswer: compareAnswers(condition.operator, rule.expected, []),
        withAnswer: compareAnswers(
          condition.operator,
          rule.expected,
          activeAnswers,
        ),
      };
    }),
  );

  /**
   * The enablement of each occurrence, dependencies first. As in Grove, a condition reads a
   * source that is not enabled as absent, also when its enablement is unknown. A source whose
   * enablement depends on an enableWhenExpression is `open`: Grove evaluates it, Preview cannot.
   */
  interface Resolved {
    state: PreviewEnablement;
    open: boolean;
  }
  const resolved = new Map<number, Resolved>();
  const outcomesOf = (index: number) =>
    (rules[index] ?? []).map((rule) => {
      if (rule === undefined) return { value: undefined, open: false };
      if ("open" in rule) return { value: undefined, open: true };
      const source = resolve(rule.sourceIndex);
      if (source.state === "enabled")
        return { value: rule.withAnswer, open: false, answers: true };
      if (!source.open) return { value: rule.withoutAnswer, open: false };
      return rule.withoutAnswer === rule.withAnswer ?
          { value: rule.withAnswer, open: false, answers: true }
        : { value: undefined, open: true, answers: true };
    });
  const stateOf = (index: number): Resolved => {
    const entry = entries[index];
    if (!entry) return { state: "notEvaluated", open: false };
    const { occurrence, parent } = entry;
    const parentState =
      parent === undefined ?
        { state: "enabled" as const, open: false }
      : resolve(parent);
    if (parentState.state === "disabled")
      return { state: "disabled", open: false };
    const { item } = occurrence;
    if (enableExpression(item.data))
      return { state: "notEvaluated", open: true };
    const { enableWhen, enableBehavior } = item.data;
    const count = conditionsOf(item.data).length;
    if (
      cyclic.has(item.uid) ||
      invalidBehavior(enableBehavior, count) ||
      (enableWhen !== undefined && !Array.isArray(enableWhen))
    )
      return { state: "notEvaluated", open: parentState.open };
    const outcomes = outcomesOf(index);
    const result = combine(
      outcomes.map(({ value }) => value),
      enableBehavior === "any" && outcomes.length > 0,
    );
    if (result === false) return { state: "disabled", open: false };
    if (parentState.state === "enabled" && result === true)
      return { state: "enabled", open: false };
    return {
      state: "notEvaluated",
      open: parentState.open || outcomes.some(({ open }) => open),
    };
  };
  const evaluating = new Set<number>();
  const resolve = (index: number): Resolved => {
    const known = resolved.get(index);
    if (known) return known;
    // Item-level cycles are excluded above, so this guards only against malformed input.
    if (evaluating.has(index)) return { state: "notEvaluated", open: false };
    evaluating.add(index);
    const result = stateOf(index);
    evaluating.delete(index);
    resolved.set(index, result);
    const occurrence = entries[index]?.occurrence;
    if (occurrence) occurrence.state = result.state;
    return result;
  };
  entries.forEach((_, index) => resolve(index));
  entries.forEach(({ occurrence }, index) => {
    const outcomes = outcomesOf(index);
    occurrence.conditions = outcomes.map(
      ({ value, answers }, condition): PreviewOccurrenceCondition => {
        if (cyclic.has(occurrence.item.uid))
          return { state: "notEvaluated", answers: [] };
        const rule = rules[index]?.[condition];
        const known = rule?.open === true ? undefined : rule;
        const source = known?.source;
        const resolvedState = value ? "met" : "notMet";
        return {
          state: value === undefined ? "notEvaluated" : resolvedState,
          source: source && { path: source.path, instance: source.instance },
          answers: known && answers ? known.activeAnswers : [],
        };
      },
    );
  });
  return roots;
};

/** Legacy definition-keyed preview. Use previewOccurrences for independent repeat answers. */
export const previewEnablement = (
  items: readonly EditorItem[],
  answers: AnswerMap,
  root?: Container,
): Map<string, PreviewEnablement> => {
  const roots = evaluateOccurrences(
    items,
    { answers: ({ item }) => answers.get(item.data.linkId), root },
    true,
  );
  const states = new Map<string, PreviewEnablement>();
  const visit = (occurrences: readonly PreviewOccurrence[]) => {
    for (const occurrence of occurrences) {
      const uid = occurrence.item.uid;
      if (!states.has(uid)) states.set(uid, occurrence.state);
      visit(occurrence.children);
    }
  };
  visit(roots);
  return states;
};

export const computeEnabled = (
  items: readonly EditorItem[],
  answers: AnswerMap,
  root?: Container,
): Set<string> =>
  new Set(
    [...previewEnablement(items, answers, root)]
      .filter(([, state]) => state === "enabled")
      .map(([uid]) => uid),
  );
