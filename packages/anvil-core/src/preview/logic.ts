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
import { readDocument, type SourceNode } from "../json/reader";
import type { PreviewAnswer } from "../plugins/types";
import { recordedQuantityAnswer } from "../standard/units";
import {
  answerOutcome,
  conditionTypes,
  combine,
  compareAnswers,
  hasValue,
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

const ITEM_CONTROL =
  "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl";

/**
 * Whether an item is the help text of the question directly above it. Grove shows a display item
 * whose first itemControl code is `help` or `help-button`, in any code system, as the footer of
 * that question: it follows the question's state, and its own conditions are never evaluated.
 */
export const isQuestionHelp = (
  item: ItemData,
  parent: ItemData | undefined,
): boolean => {
  if (
    item.type !== "display" ||
    !parent ||
    parent.type === "group" ||
    parent.type === "display"
  )
    return false;
  const control = getExtension(item, ITEM_CONTROL)?.valueCodeableConcept;
  const codings =
    isObject(control) && Array.isArray(control.coding) ?
      (control.coding as unknown[])
    : [];
  const [coding] = codings;
  return (
    isObject(coding) &&
    (coding.code === "help" || coding.code === "help-button")
  );
};

const conditionsOf = (
  item: ItemData,
  parent: ItemData | undefined,
): unknown[] =>
  Array.isArray(item.enableWhen) && !isQuestionHelp(item, parent) ?
    item.enableWhen
  : [];

/** An enableBehavior other than `all` or `any`. A missing one means `all`, as in Grove. */
export const invalidBehavior = (behavior: unknown): boolean =>
  behavior !== undefined && behavior !== "any" && behavior !== "all";

/** The questionnaire that holds the items, for the unit value sets it contains. */
type Container = { contained?: unknown } | undefined;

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

/**
 * The nodes on a dependency cycle: Tarjan's strongly connected components with an explicit
 * stack, where a node is cyclic when its component has more than one node or it depends on itself.
 */
const cyclicNodes = (
  dependencies: ReadonlyMap<string, string[]>,
): Set<string> => {
  const cyclic = new Set<string>();
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const lower = (uid: string, value: number | undefined) =>
    low.set(uid, Math.min(low.get(uid) ?? 0, value ?? 0));
  const visit = (uid: string) => {
    order.set(uid, order.size);
    low.set(uid, order.size - 1);
    stack.push(uid);
    onStack.add(uid);
    return { uid, next: 0 };
  };
  const close = (uid: string) => {
    const component: string[] = [];
    let member = stack.pop();
    while (member !== undefined) {
      onStack.delete(member);
      component.push(member);
      if (member === uid) break;
      member = stack.pop();
    }
    if (component.length > 1 || dependencies.get(uid)?.includes(uid))
      for (const node of component) cyclic.add(node);
  };
  for (const root of dependencies.keys()) {
    if (order.has(root)) continue;
    const work = [visit(root)];
    for (let frame = work.at(-1); frame; frame = work.at(-1)) {
      const source = dependencies.get(frame.uid)?.[frame.next];
      frame.next += 1;
      if (source === undefined) {
        work.pop();
        const caller = work.at(-1);
        if (caller) lower(caller.uid, low.get(frame.uid));
        if (low.get(frame.uid) === order.get(frame.uid)) close(frame.uid);
      } else if (!order.has(source)) work.push(visit(source));
      else if (onStack.has(source)) lower(frame.uid, order.get(source));
    }
  }
  return cyclic;
};

/**
 * Items that may be on a dependency cycle in Grove: every condition whose question names an
 * item adds an edge, whether or not Preview can compare it, as do enclosing items.
 */
const possibleCycles = (items: readonly EditorItem[]): Set<string> => {
  const byLinkId = new Map<string, string[]>();
  walkItems(items, (item) => {
    const { linkId } = item.data;
    if (typeof linkId === "string" && linkId)
      byLinkId.set(linkId, [...(byLinkId.get(linkId) ?? []), item.uid]);
  });
  const dependencies = new Map<string, string[]>();
  walkItems(items, (item, parent) => {
    dependencies.set(item.uid, [
      ...(parent ? [parent.uid] : []),
      ...conditionsOf(item.data, parent?.data).flatMap((condition) =>
        (
          isObject<QuestionnaireEnableWhen>(condition) &&
          typeof condition.question === "string"
        ) ?
          (byLinkId.get(condition.question) ?? [])
        : [],
      ),
    ]);
  });
  return cyclicNodes(dependencies);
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
    // As in the guide, only a condition with an outcome for its question creates a dependency.
    for (const condition of conditionsOf(item.data, parent?.data)) {
      const valid =
        isObject<QuestionnaireEnableWhen>(condition) &&
        conditionSource(condition, byLinkId);
      if (valid) sources.push(valid.source.uid);
    }
    dependencies.set(item.uid, sources);
  });

  return cyclicNodes(dependencies);
};

/** Reads the spelling of the number at a definition path, such as `Questionnaire.item[0].enableWhen[1].answerDecimal`. */
const decimalSpelling = (
  source: string | undefined,
): ((path: string) => string | undefined) => {
  if (source === undefined) return () => undefined;
  let root: SourceNode | undefined;
  try {
    root = readDocument(source);
  } catch {
    return () => undefined;
  }
  return (path) => {
    let node: SourceNode | undefined = root;
    for (const [, key, index] of path.matchAll(/\.(\w+)(?:\[(\d+)\])?/g)) {
      if (node?.kind !== "object" || key === undefined) return undefined;
      node = node.members.get(key)?.node;
      if (index !== undefined)
        node =
          node?.kind === "array" ? node.elements[Number(index)] : undefined;
    }
    return node?.kind === "primitive" && typeof node.value === "number" ?
        source.slice(node.start, node.end)
      : undefined;
  };
};

/** The condition's answer with the spelling of its decimal, where the source has the same number. */
const exactExpected = (
  expected: PreviewAnswer,
  path: string,
  spelling: (path: string) => string | undefined,
): PreviewAnswer => {
  const quantity = expected.type === "Quantity" && isObject(expected.value);
  const number =
    quantity && isObject(expected.value) ?
      expected.value.value
    : expected.value;
  if (typeof number !== "number" || (!quantity && expected.type !== "Decimal"))
    return expected;
  const text = spelling(
    `${path}.answer${expected.type}${quantity ? ".value" : ""}`,
  );
  // A spelling of another number belongs to a different document than the items.
  return text !== undefined && Number(text) === number ?
      { ...expected, text }
    : expected;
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
  const cyclic = possibleCycles(items);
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
  const spelling = decimalSpelling(input.source);
  // `undefined` marks a condition that cannot be evaluated, as in Grove; `{ open: true }` marks
  // one that Grove can evaluate but the flat answer map cannot.
  const rules = entries.map(({ occurrence, parent }, index) =>
    conditionsOf(
      occurrence.item.data,
      parent === undefined ? undefined : entries[parent]?.occurrence.item.data,
    ).map((condition) => {
      if (!isObject<QuestionnaireEnableWhen>(condition)) return undefined;
      const found = conditionSource(condition, byLinkId);
      if (!found) return undefined;
      const position =
        Array.isArray(occurrence.item.data.enableWhen) ?
          occurrence.item.data.enableWhen.indexOf(condition)
        : -1;
      const rule =
        position < 0 ? found : (
          {
            ...found,
            expected: exactExpected(
              found.expected,
              `${occurrence.path}.enableWhen[${String(position)}]`,
              spelling,
            ),
          }
        );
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
        // Grove compares an answer in the unit it records for it.
        withAnswer: answerOutcome(
          condition.operator,
          rule.expected,
          activeAnswers.map((answer) =>
            recordedQuantityAnswer(source.item.data, answer, input.root),
          ),
          conditionTypes(source.item.data.type),
        ),
      };
    }),
  );

  /**
   * The enablement of each occurrence, dependencies first. A condition reads a disabled source
   * as absent; a source whose enablement is unknown decides it only where its outcome is the same
   * with and without answers, as the guide's reference validator decides.
   */
  const resolved = new Map<number, PreviewEnablement>();
  const stateAt = (index: number) => resolved.get(index) ?? "notEvaluated";
  const outcomesOf = (index: number) =>
    (rules[index] ?? []).map((rule) => {
      if (rule === undefined || "open" in rule)
        return { value: undefined, answers: false };
      const source = stateAt(rule.sourceIndex);
      if (source === "enabled")
        return { value: rule.withAnswer, answers: true };
      if (source === "disabled")
        return { value: rule.withoutAnswer, answers: false };
      return {
        value:
          rule.withoutAnswer === rule.withAnswer ?
            rule.withoutAnswer
          : undefined,
        answers: true,
      };
    });
  const stateOf = (index: number): PreviewEnablement => {
    const entry = entries[index];
    if (!entry) return "notEvaluated";
    const { occurrence, parent } = entry;
    const parentState = parent === undefined ? "enabled" : stateAt(parent);
    if (parentState === "disabled") return "disabled";
    const container = parent === undefined ? undefined : entries[parent];
    if (isQuestionHelp(occurrence.item.data, container?.occurrence.item.data))
      return parentState;
    // An item beneath a question is shown only once that question has an answer.
    if (
      container &&
      container.occurrence.item.data.type !== "group" &&
      !container.activeAnswers.some(hasValue)
    )
      return "disabled";
    const { item } = occurrence;
    // An item whose enablement depends on itself cannot be evaluated.
    if (cyclic.has(item.uid)) return "notEvaluated";
    const { enableWhen, enableBehavior } = item.data;
    if (
      enableExpression(item.data) ||
      invalidBehavior(enableBehavior) ||
      (enableWhen !== undefined && !Array.isArray(enableWhen))
    )
      return "notEvaluated";
    const outcomes = outcomesOf(index);
    const any = enableBehavior === "any" && outcomes.length > 0;
    const result = combine(
      outcomes.map(({ value }) => value),
      any,
    );
    if (result === false) return "disabled";
    return parentState === "enabled" && result === true ?
        "enabled"
      : "notEvaluated";
  };
  const dependenciesOf = (index: number): number[] => {
    const parent = entries[index]?.parent;
    return [
      ...(parent === undefined ? [] : [parent]),
      ...(rules[index] ?? []).flatMap((rule) =>
        typeof rule?.sourceIndex === "number" ? [rule.sourceIndex] : [],
      ),
    ];
  };
  // A post-order walk with an explicit stack, as Grove's `evaluate`, so long chains do not
  // exhaust the call stack. An occurrence that is still being expanded reads as unknown.
  const expanded = new Set<number>();
  entries.forEach((_, start) => {
    const stack = [start];
    for (
      let current = stack.at(-1);
      current !== undefined;
      current = stack.at(-1)
    ) {
      if (resolved.has(current)) {
        stack.pop();
        continue;
      }
      const pending =
        expanded.has(current) ?
          []
        : dependenciesOf(current).filter(
            (dependency) =>
              !resolved.has(dependency) && !expanded.has(dependency),
          );
      if (pending.length > 0) {
        expanded.add(current);
        stack.push(...pending);
        continue;
      }
      stack.pop();
      const result = stateOf(current);
      resolved.set(current, result);
      const occurrence = entries[current]?.occurrence;
      if (occurrence) occurrence.state = result;
    }
  });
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
  source?: string,
): Map<string, PreviewEnablement> => {
  const roots = evaluateOccurrences(
    items,
    { answers: ({ item }) => answers.get(item.data.linkId), root, source },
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
