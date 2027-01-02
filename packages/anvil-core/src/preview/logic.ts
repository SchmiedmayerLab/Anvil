//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { EditorItem, ItemData } from "../document/model";
import { walkItems } from "../document/tree";
import { allowedEnableWhenAnswerTypes } from "../fhir/constants";
import { getExtension } from "../fhir/extensions";
import type {
  EnableWhenOperator,
  QuestionnaireEnableWhen,
} from "../fhir/types";
import { resolveValueSet, valueSetCodings } from "../fhir/valueSets";
import { isObject } from "../json";
import { readDocument, type SourceNode } from "../json/reader";
import type { PreviewAnswer } from "../plugins/types";
import { recordedQuantityAnswer, UNIT_VALUE_SET_URL } from "../standard/units";
import {
  answerOutcome,
  combine,
  expectedAnswer,
  isAnswer,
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
import {
  type Container,
  initialAnswerEntries,
  recordedTime,
} from "./startingAnswers";

/** Preview answers by linkId. */
export type AnswerMap = ReadonlyMap<string, PreviewAnswer[]>;

/** The answers of {@link initialAnswerEntries}. */
export const initialAnswers = (
  item: ItemData,
  root?: Container,
): PreviewAnswer[] =>
  initialAnswerEntries(item, root).map(({ answer }) => answer);

/** The answers of {@link initialAnswers} by linkId; `root` is the questionnaire of the items. */
export const initialAnswerMap = (
  items: readonly EditorItem[],
  root: Container,
): Map<string, PreviewAnswer[]> => {
  const map = new Map<string, PreviewAnswer[]>();
  walkItems(items, (item) => {
    const answers = initialAnswers(item.data, root);
    if (answers.length > 0 && item.data.linkId)
      map.set(item.data.linkId, answers);
  });
  return map;
};

const ENABLE_EXPRESSION =
  "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression";

export const enableExpression = (item: ItemData) =>
  getExtension(item, ENABLE_EXPRESSION);

/** Whether the item has an expression that decides its enablement or its answer, which Preview does not evaluate. */
export const hasUnevaluatedExpression = (item: ItemData): boolean =>
  enableExpression(item) !== undefined ||
  hasExpression(item, "calculatedExpression") ||
  hasExpression(item, "initialExpression");

const hasExpression = (
  item: ItemData,
  name: "calculatedExpression" | "initialExpression",
): boolean =>
  getExtension(
    item,
    `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-${name}`,
  ) !== undefined;

/**
 * Whether an expression, which Preview does not evaluate, decides the item's answer: an initial
 * expression while there is none, and a calculated expression always, because Grove replaces the
 * answer with each new result.
 */
const isAnswerUnknown = (item: ItemData, answered: boolean): boolean =>
  hasExpression(item, "calculatedExpression") ||
  (!answered && hasExpression(item, "initialExpression"));

/**
 * Whether Grove may record the answer differently because of a value set that is not known here
 * or was not known when the answer was read.
 * A Coding takes the system and the Unicode form of the option it names, and a Quantity takes the
 * only unit of its question.
 */
const isRecordingOpen = (
  item: ItemData,
  { type, value }: PreviewAnswer,
  root: Container,
): boolean => {
  if (!isObject(value)) return false;
  if (type === "Quantity")
    return (
      root === undefined && getExtension(item, UNIT_VALUE_SET_URL) !== undefined
    );
  if (type !== "Coding" || typeof item.answerValueSet !== "string")
    return false;
  const valueSet = resolveValueSet(root ?? {}, item.answerValueSet);
  if (valueSet)
    return (
      value.system === undefined &&
      valueSetCodings(valueSet).some(
        ({ system, code }) => system !== undefined && code === value.code,
      )
    );
  return (
    value.system === undefined ||
    // Only a character outside ASCII has other forms in practice.
    (typeof value.code === "string" && /[^ -~]/.test(value.code))
  );
};

const conditionsOf = (item: ItemData): unknown[] =>
  Array.isArray(item.enableWhen) ? item.enableWhen : [];

/**
 * Whether an item's enableBehavior leaves its enablement undefined: FHIR R4 requires `all` or
 * `any` for several conditions and gives a missing one no meaning.
 */
export const invalidBehavior = (item: ItemData): boolean => {
  const behavior: unknown = item.enableBehavior;
  return behavior === undefined ?
      Array.isArray(item.enableWhen) && item.enableWhen.length > 1
    : behavior !== "any" && behavior !== "all";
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
        matchesQuestion(condition.operator, expected, source.data)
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
    for (const condition of conditionsOf(item.data)) {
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
  // Read only once a condition compares with a decimal.
  let root: SourceNode | null | undefined;
  const document = () => {
    if (root === undefined) {
      try {
        root = readDocument(source);
      } catch {
        root = null;
      }
    }
    return root ?? undefined;
  };
  return (path) => {
    let node: SourceNode | undefined = document();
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

/** The answer Grove compares: a quantity in the unit it records, and the time of an option. */
const recordedAnswer = (
  item: ItemData,
  answer: PreviewAnswer,
  root: Container,
): PreviewAnswer =>
  answer.type === "Time" && item.type !== "time" ?
    { type: "Time", value: recordedTime(answer.value) }
  : recordedQuantityAnswer(item, answer, root);

/**
 * The outcome of a condition for one answer of its question, as Preview decides it: unknown where
 * Grove may record the answer differently.
 */
export const outcomeForAnswer = (
  item: ItemData,
  operator: EnableWhenOperator,
  expected: PreviewAnswer,
  answer: PreviewAnswer,
  root: Container,
  /** The answer types of the question, from {@link allowedEnableWhenAnswerTypes}. */
  answerTypes: readonly string[] = allowedEnableWhenAnswerTypes(item),
): boolean | undefined =>
  operator !== "exists" && isRecordingOpen(item, answer, root) ?
    undefined
  : answerOutcome(
      operator,
      expected,
      [recordedAnswer(item, answer, root)],
      answerTypes,
    );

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
  const spelling = decimalSpelling(input.source);
  const answerUnknown = (item: ItemData, answered: boolean) =>
    !input.recorded && isAnswerUnknown(item, answered);
  // `undefined` marks a condition that cannot be evaluated, as in Grove; `{ open: true }` marks
  // one that Grove can evaluate but the flat answer map cannot.
  const rules = entries.map(({ occurrence }, index) =>
    conditionsOf(occurrence.item.data).map((condition, position) => {
      if (!isObject<QuestionnaireEnableWhen>(condition)) return undefined;
      const found = conditionSource(condition, byLinkId);
      if (!found) return undefined;
      const rule = {
        ...found,
        expected: exactExpected(
          found.expected,
          `${occurrence.path}.enableWhen[${String(position)}]`,
          spelling,
        ),
      };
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
      // Grove answers such a question itself, with a value that is unknown here.
      if (
        answerUnknown(source.item.data, activeAnswers.some(isAnswer)) ||
        (!input.recorded &&
          condition.operator !== "exists" &&
          activeAnswers.some((answer) =>
            isRecordingOpen(source.item.data, answer, input.root),
          ))
      )
        return {
          source,
          sourceIndex,
          activeAnswers,
          withoutAnswer: answerOutcome(condition.operator, rule.expected, []),
          withAnswer: undefined,
        };
      return {
        source,
        sourceIndex,
        activeAnswers,
        withoutAnswer: answerOutcome(condition.operator, rule.expected, []),
        withAnswer: answerOutcome(
          condition.operator,
          rule.expected,
          activeAnswers.map((answer) =>
            input.recorded ? answer : (
              recordedAnswer(source.item.data, answer, input.root)
            ),
          ),
          allowedEnableWhenAnswerTypes(source.item.data),
          input.recorded,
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
    // A question or group beneath a question belongs to one of its answers, so it is shown
    // only once that question has an answer, also one without a value. A display item
    // annotates the question itself, such as help text, and needs no answer.
    if (
      container &&
      container.occurrence.item.data.type !== "group" &&
      occurrence.item.data.type !== "display"
    ) {
      const answered =
        input.recorded ?
          // As in Grove, also an answer that no condition can read has questions beneath it.
          container.occurrence.answers.length > 0
        : container.activeAnswers.some(isAnswer);
      if (answerUnknown(container.occurrence.item.data, answered))
        return "notEvaluated";
      if (!answered) return "disabled";
    }
    const { item } = occurrence;
    // An item whose enablement depends on itself cannot be evaluated.
    if (cyclic.has(item.uid)) return "notEvaluated";
    const { enableWhen, enableBehavior } = item.data;
    if (
      enableExpression(item.data) ||
      invalidBehavior(item.data) ||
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
        for (const dependency of pending) stack.push(dependency);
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
  source?: string,
): Set<string> =>
  new Set(
    [...previewEnablement(items, answers, root, source)]
      .filter(([, state]) => state === "enabled")
      .map(([uid]) => uid),
  );
