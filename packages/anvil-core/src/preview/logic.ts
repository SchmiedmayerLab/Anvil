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

/** Whether one well-formed condition holds against the supplied answers. */
export const evaluateCondition = (
  condition: QuestionnaireEnableWhen,
  answers: AnswerMap,
): boolean => {
  const expected = expectedAnswer(condition);
  return (
    expected !== undefined &&
    compareAnswers(
      condition.operator,
      expected,
      answers.get(condition.question) ?? [],
    ) === true
  );
};

const ENABLE_EXPRESSION =
  "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression";

export const enableExpression = (item: ItemData) =>
  getExtension(item, ENABLE_EXPRESSION);

const conditionsOf = (item: ItemData): unknown[] =>
  Array.isArray(item.enableWhen) ? item.enableWhen : [];

export const invalidBehavior = (behavior: unknown, count: number): boolean =>
  behavior === undefined ? count > 1 : behavior !== "any" && behavior !== "all";

export const isItemEnabled = (item: ItemData, answers: AnswerMap): boolean => {
  const conditions = conditionsOf(item);
  if (
    enableExpression(item) ||
    invalidBehavior(item.enableBehavior, conditions.length) ||
    (item.enableWhen !== undefined && !Array.isArray(item.enableWhen))
  )
    return false;
  return (
    combine(
      conditions.map((c) => {
        if (!isObject<QuestionnaireEnableWhen>(c)) return undefined;
        const expected = expectedAnswer(c);
        return (
          expected &&
          compareAnswers(c.operator, expected, answers.get(c.question) ?? [])
        );
      }),
      item.enableBehavior === "any" && conditions.length > 0,
    ) === true
  );
};

const conditionSource = (
  condition: QuestionnaireEnableWhen,
  byLinkId: ReadonlyMap<string, EditorItem | null>,
) => {
  const source = byLinkId.get(condition.question);
  const expected = expectedAnswer(condition);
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
export const cyclicEnablement = (items: readonly EditorItem[]): Set<string> => {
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
          conditionSource(condition, byLinkId);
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
  const cyclic = cyclicEnablement(items);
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
  const rules = entries.map(({ occurrence }, index) =>
    conditionsOf(occurrence.item.data).map((condition) => {
      if (!isObject<QuestionnaireEnableWhen>(condition)) return undefined;
      const rule = conditionSource(condition, byLinkId);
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
      if (!sourceEntry) return undefined;
      const { occurrence: source, activeAnswers } = sourceEntry;
      // The legacy linkId map cannot distinguish answers under repeated containers.
      if (
        flatAnswers &&
        source.instance.length > 0 &&
        source.instance.some(({ path }) => repeatingPaths.has(path))
      )
        return undefined;
      if (
        flatAnswers &&
        source.item.data.repeats === true &&
        occurrence.instance.some(({ path }) => path === source.path)
      )
        return undefined;
      return {
        source,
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

  const outcomesOf = (index: number) =>
    (rules[index] ?? []).map((rule) => {
      if (!rule) return undefined;
      if (rule.source.state === "disabled") return rule.withoutAnswer;
      if (
        rule.source.state === "enabled" ||
        rule.withoutAnswer === rule.withAnswer
      )
        return rule.withAnswer;
      return undefined;
    });
  const stateOf = (
    occurrence: PreviewOccurrence,
    index: number,
    parentState: PreviewEnablement,
  ): PreviewEnablement => {
    if (parentState === "disabled") return "disabled";
    const { item } = occurrence;
    if (cyclic.has(item.uid) || enableExpression(item.data))
      return "notEvaluated";
    const outcomes = outcomesOf(index);
    const { enableWhen, enableBehavior } = item.data;
    if (
      invalidBehavior(enableBehavior, outcomes.length) ||
      (enableWhen !== undefined && !Array.isArray(enableWhen))
    )
      return "notEvaluated";
    const result = combine(
      outcomes,
      enableBehavior === "any" && outcomes.length > 0,
    );
    if (result === false) return "disabled";
    if (parentState === "enabled" && result === true) return "enabled";
    return "notEvaluated";
  };

  // Settled inputs and results independent of unknown inputs are safe to use on the next pass.
  let changed = true;
  while (changed) {
    changed = false;
    entries.forEach(({ occurrence, parent }, index) => {
      if (occurrence.state !== "notEvaluated") return;
      const parentState =
        parent === undefined ? "enabled" : (
          (entries[parent]?.occurrence.state ?? "notEvaluated")
        );
      const result = stateOf(occurrence, index, parentState);
      if (result === "notEvaluated") return;
      occurrence.state = result;
      changed = true;
    });
  }
  entries.forEach(({ occurrence }, index) => {
    occurrence.conditions = outcomesOf(index).map(
      (outcome, condition): PreviewOccurrenceCondition => {
        if (cyclic.has(occurrence.item.uid))
          return { state: "notEvaluated", answers: [] };
        const rule = rules[index]?.[condition];
        const source = rule?.source;
        const resolved = outcome ? "met" : "notMet";
        return {
          state: outcome === undefined ? "notEvaluated" : resolved,
          source: source && { path: source.path, instance: source.instance },
          answers:
            rule && rule.source.state !== "disabled" ? rule.activeAnswers : [],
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
): Map<string, PreviewEnablement> => {
  const roots = evaluateOccurrences(
    items,
    { answers: ({ item }) => answers.get(item.data.linkId) },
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
): Set<string> =>
  new Set(
    [...previewEnablement(items, answers)]
      .filter(([, state]) => state === "enabled")
      .map(([uid]) => uid),
  );
