//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { defined } from "../assert";
import { isQuestionType } from "../fhir/constants";
import type {
  EnableWhenOperator,
  QuestionnaireEnableWhen,
} from "../fhir/types";
import {
  formatValue,
  getChoice,
  hasCodedQuantityUnit,
  valuesEqual,
} from "../fhir/values";
import { isObject } from "../json";
import {
  combine,
  compareAnswers,
  expectedAnswer,
  matchesQuestion,
} from "../preview/comparison";
import {
  cyclicEnablement,
  enableExpression,
  invalidBehavior,
  isQuestionHelp,
} from "../preview/logic";
import type { EditorDocument, EditorItem } from "./model";
import { walkItems } from "./tree";

/**
 * What a condition refers to: an earlier question (`ok`), no item at all (`missing`),
 * a group or display item (`not-a-question`), the item itself (`self`), or an item that
 * comes after the item in document order (`later`).
 */
export type FlowConditionStatus =
  "ok" | "missing" | "ambiguous" | "not-a-question" | "self" | "later";

/** One enableWhen condition of an item. */
export interface FlowCondition {
  /** Index in the item's `enableWhen`. */
  index: number;
  /** The linkId the condition refers to; empty when it has none. */
  question: string;
  operator: EnableWhenOperator | undefined;
  /** The answer it compares with, formatted for reading; undefined for `exists` or no answer. */
  answer: string | undefined;
  /** For `exists`: whether the question must be answered (true) or unanswered (false). */
  answered: boolean | undefined;
  /** The unique item the condition refers to. */
  sourceUid: string | undefined;
  status: FlowConditionStatus;
}

export interface FlowItemRow {
  kind: "item";
  item: EditorItem;
  depth: number;
  parentUid: string | null;
  /** How the item's conditions combine. */
  behavior: "all" | "any";
  /** False when the layout finds that no answers can enable the item. */
  reachable: boolean;
  cyclic: boolean;
  expression: boolean;
  /** This row has an unevaluated expression or an unresolved condition. */
  unresolved: boolean;
  /** This row remains unevaluated because an ancestor has an expression gate. */
  ancestorExpression: boolean;
  /** The conditions of other items (and the item itself) that refer to this item. */
  dependents: Array<{ uid: string; index: number }>;
}

export interface FlowConditionRow {
  kind: "condition";
  /** The item that has the condition. */
  uid: string;
  depth: number;
  condition: FlowCondition;
}

/** The rows of the flow in document order: each item, then its conditions, then its children. */
export type FlowRow = FlowItemRow | FlowConditionRow;

/** A condition drawn from the row of the item it refers to to its own row. */
export interface FlowEdge {
  /** Row of the item the condition refers to. */
  from: number;
  /** Row of the condition. */
  to: number;
  /**
   * Column of the edge, from 0 next to the rows outwards. Edges that share rows have
   * different lanes, unless they leave the same item in the same direction.
   */
  lane: number;
  sourceUid: string;
  /** The item that has the condition. */
  targetUid: string;
  /** Index in the target's `enableWhen`. */
  index: number;
  status: FlowConditionStatus;
}

export interface FlowLayout {
  rows: FlowRow[];
  edges: FlowEdge[];
  /** The number of lanes the edges use. */
  lanes: number;
}

const OPERATORS: readonly string[] = [
  "exists",
  "=",
  "!=",
  ">",
  "<",
  ">=",
  "<=",
];

/** An item's conditions with their indexes. Imported JSON: the entries are not guaranteed to be objects. */
const rawConditions = (
  item: EditorItem,
): Array<[number, QuestionnaireEnableWhen]> =>
  (Array.isArray(item.data.enableWhen) ? item.data.enableWhen : []).flatMap(
    (ew, index): Array<[number, QuestionnaireEnableWhen]> =>
      isObject<QuestionnaireEnableWhen>(ew) ? [[index, ew]] : [],
  );

/** The answer a condition compares with, preferring the display of the source's matching option. */
const answerText = (
  condition: QuestionnaireEnableWhen,
  source: EditorItem | undefined,
): string | undefined => {
  const answer = getChoice(condition, "answer");
  if (!answer || condition.operator === "exists") return undefined;
  const options =
    Array.isArray(source?.data.answerOption) ? source.data.answerOption : [];
  const option = options.find((o) => {
    const value = getChoice(o, "value");
    return (
      value?.type === answer.type &&
      valuesEqual(answer.type, value.value, answer.value)
    );
  });
  if (answer.type === "Coding") {
    if (!isObject(answer.value)) return undefined;
    const fromOption = getChoice(option, "value")?.value;
    const text = (value: unknown, key: string) =>
      isObject(value) && typeof value[key] === "string" ?
        value[key]
      : undefined;
    return formatValue("Coding", {
      code: text(answer.value, "code"),
      display: text(answer.value, "display") ?? text(fromOption, "display"),
    });
  }
  const text = formatValue(answer.type, answer.value);
  return answer.type === "String" ? `“${text}”` : text;
};

const statusOf = (
  item: EditorItem,
  source: EditorItem | undefined,
  order: ReadonlyMap<string, number>,
): FlowConditionStatus => {
  if (!source) return "missing";
  if (!isQuestionType(source.data.type)) return "not-a-question";
  if (source === item) return "self";
  return (order.get(source.uid) ?? 0) > (order.get(item.uid) ?? 0) ?
      "later"
    : "ok";
};

/** An ordered Quantity condition without a coded unit, which no answer satisfies. */
const uncodedOrder = (
  operator: EnableWhenOperator,
  expected: NonNullable<ReturnType<typeof expectedAnswer>>,
): boolean =>
  operator !== "exists" &&
  operator !== "=" &&
  operator !== "!=" &&
  expected.type === "Quantity" &&
  isObject(expected.value) &&
  !hasCodedQuantityUnit(expected.value);

/** A Quantity condition with only one of a unit system and code, which equals no answer. */
const partlyCoded = (
  expected: NonNullable<ReturnType<typeof expectedAnswer>>,
): boolean =>
  expected.type === "Quantity" &&
  isObject(expected.value) &&
  [expected.value.system, expected.value.code].filter(
    (part) => typeof part === "string" && part !== "",
  ).length === 1;

/** A closed choice with inline options can rule out an equality independently of its answers. */
const allowsEquality = (
  source: EditorItem,
  expected: NonNullable<ReturnType<typeof expectedAnswer>>,
): boolean => {
  const { type, answerOption, answerValueSet } = source.data;
  if (
    type !== "choice" ||
    answerValueSet ||
    !Array.isArray(answerOption) ||
    answerOption.length === 0
  )
    return true;
  return answerOption.some((option) => {
    const value = getChoice(option, "value");
    return !value || compareAnswers("=", expected, [value]) !== false;
  });
};

const flowRule = (
  condition: unknown,
  sourcesOf: (condition: QuestionnaireEnableWhen) => readonly EditorItem[],
) => {
  if (!isObject<QuestionnaireEnableWhen>(condition)) return undefined;
  const sources = sourcesOf(condition);
  const [source] = sources;
  const expected = expectedAnswer(condition);
  const { operator } = condition;
  if (
    sources.length !== 1 ||
    !source ||
    !expected ||
    !matchesQuestion(operator, expected, source.data.type)
  )
    return undefined;
  return {
    source: source.uid,
    withAnswers:
      operator === "=" ?
        allowsEquality(source, expected) && !partlyCoded(expected)
      : !uncodedOrder(operator, expected),
    withoutAnswers: compareAnswers(operator, expected, []),
  };
};

/** Assign lanes so that edges sharing rows do not overlap: shorter edges get the inner lanes. */
const assignLanes = (
  edges: ReadonlyArray<Omit<FlowEdge, "lane">>,
): FlowEdge[] => {
  const spans = edges.map((edge, i) => ({
    i,
    edge,
    low: Math.min(edge.from, edge.to),
    high: Math.max(edge.from, edge.to),
    down: edge.to > edge.from,
  }));
  spans.sort(
    (a, b) => a.high - a.low - (b.high - b.low) || a.low - b.low || a.i - b.i,
  );
  const lanes: Array<typeof spans> = [];
  const out: FlowEdge[] = [];
  for (const span of spans) {
    const conflicts = (other: (typeof spans)[number]) =>
      span.low <= other.high &&
      other.low <= span.high &&
      // Edges that leave one item in the same direction share a trunk.
      !(other.edge.from === span.edge.from && other.down === span.down);
    let lane = lanes.findIndex((list) => !list.some(conflicts));
    if (lane < 0) lane = lanes.push([]) - 1;
    defined(lanes[lane], "the lane").push(span);
    out[span.i] = { ...span.edge, lane };
  }
  return out;
};

/** The enableWhenExpression that gates an item. Help text of a question has none. */
const gateExpression = (item: EditorItem, parent: EditorItem | null) =>
  isQuestionHelp(item.data, parent?.data) ? undefined : (
    enableExpression(item.data)
  );

const classifyReachability = (
  all: readonly EditorItem[],
  parents: ReadonlyMap<string, EditorItem | null>,
  sourcesOf: (condition: QuestionnaireEnableWhen) => readonly EditorItem[],
  cyclic: ReadonlySet<string>,
) => {
  const rules = new Map(
    all.map((item) => {
      // Help text follows its question, and Grove never evaluates its own conditions.
      if (isQuestionHelp(item.data, parents.get(item.uid)?.data))
        return [item.uid, []];
      const { enableWhen, enableBehavior } = item.data;
      const valid = enableWhen === undefined || Array.isArray(enableWhen);
      const conditions: unknown[] = Array.isArray(enableWhen) ? enableWhen : [];
      if (!valid || invalidBehavior(enableBehavior))
        return [item.uid, undefined];
      return [item.uid, conditions.map((c) => flowRule(c, sourcesOf))];
    }),
  );

  const settled = new Map<string, boolean>();
  const resolve = (rule: ReturnType<typeof flowRule>): boolean | undefined => {
    if (!rule) return undefined;
    const source = settled.get(rule.source);
    if (source === false) return rule.withoutAnswers;
    if (source === true) return rule.withAnswers;
    // A condition that holds without answers, such as "!=" or "exists" false, can enable the
    // item whether or not the source is shown, because the source can stay unanswered.
    if (rule.withoutAnswers === true) return true;
    return !rule.withAnswers && rule.withoutAnswers === false ?
        false
      : undefined;
  };
  const outcome = (item: EditorItem): boolean | undefined => {
    const parent = parents.get(item.uid);
    const parentOutcome = parent ? settled.get(parent.uid) : true;
    // Neither Preview nor Grove shows an item beneath a display item.
    if (parentOutcome === false || parent?.data.type === "display")
      return false;
    const conditions = rules.get(item.uid);
    if (
      cyclic.has(item.uid) ||
      gateExpression(item, parent ?? null) ||
      !conditions
    )
      return undefined;
    const own = combine(
      conditions.map(resolve),
      item.data.enableBehavior === "any" && conditions.length > 0,
    );
    return combine([parentOutcome, own], false);
  };

  // Flow evaluates possible paths. Settling only decisive outcomes lets unresolved sources
  // propagate through any number of dependencies without treating their answers as absent.
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of all) {
      if (settled.has(item.uid)) continue;
      const state = outcome(item);
      if (state === undefined) continue;
      settled.set(item.uid, state);
      changed = true;
    }
  }
  return settled;
};

/**
 * Lay out a questionnaire's flow: its items in document order with their enableWhen
 * conditions, and an edge from each item a condition refers to to that condition.
 * Also works out which items can never be enabled: items whose conditions refer to a
 * question that can never be enabled or depend on each other in a cycle.
 * Unresolved references and unsupported expression gates have their own diagnostics.
 * The analysis checks conditions individually, without solving whether their answers can coexist.
 */
export const layoutFlow = (doc: EditorDocument): FlowLayout => {
  const order = new Map<string, number>();
  const byLinkId = new Map<string, EditorItem[]>();
  const parents = new Map<string, EditorItem | null>();
  const all: EditorItem[] = [];
  const expressionGates = new Set<string>();
  walkItems(doc.items, (item, parent) => {
    order.set(item.uid, all.length);
    all.push(item);
    parents.set(item.uid, parent);
    if (
      gateExpression(item, parent) ||
      (parent && expressionGates.has(parent.uid))
    )
      expressionGates.add(item.uid);
    const { linkId } = item.data;
    if (typeof linkId === "string" && linkId)
      byLinkId.set(linkId, [...(byLinkId.get(linkId) ?? []), item]);
  });
  const sourcesOf = (condition: QuestionnaireEnableWhen) =>
    (typeof condition.question === "string" ?
      byLinkId.get(condition.question)
    : undefined) ?? [];
  const cyclic = cyclicEnablement(doc.items);
  const reachability = classifyReachability(all, parents, sourcesOf, cyclic);

  const rows: FlowRow[] = [];
  const itemRows = new Map<string, FlowItemRow>();
  const rowOf = new Map<string, number>();
  const pending: Array<Omit<FlowEdge, "lane" | "from">> = [];
  walkItems(doc.items, (item, parent, path) => {
    const depth = path.length - 1;
    const row: FlowItemRow = {
      kind: "item",
      item,
      depth,
      parentUid: parent?.uid ?? null,
      behavior: item.data.enableBehavior === "any" ? "any" : "all",
      reachable: reachability.get(item.uid) === true,
      cyclic: cyclic.has(item.uid),
      expression: gateExpression(item, parent) !== undefined,
      unresolved: !reachability.has(item.uid) && !cyclic.has(item.uid),
      ancestorExpression:
        expressionGates.has(item.uid) && !gateExpression(item, parent),
      dependents: [],
    };
    rowOf.set(item.uid, rows.length);
    itemRows.set(item.uid, row);
    rows.push(row);
    for (const [index, ew] of rawConditions(item)) {
      const sources = sourcesOf(ew);
      const source = sources.length === 1 ? sources[0] : undefined;
      const condition: FlowCondition = {
        index,
        question: typeof ew.question === "string" ? ew.question : "",
        operator: OPERATORS.includes(ew.operator) ? ew.operator : undefined,
        answer: answerText(ew, source),
        answered:
          ew.operator === "exists" ? ew.answerBoolean !== false : undefined,
        sourceUid: source?.uid,
        status:
          sources.length > 1 ? "ambiguous" : statusOf(item, source, order),
      };
      if (source)
        pending.push({
          to: rows.length,
          sourceUid: source.uid,
          targetUid: item.uid,
          index,
          status: condition.status,
        });
      rows.push({
        kind: "condition",
        uid: item.uid,
        depth: depth + 1,
        condition,
      });
    }
    return undefined;
  });

  for (const edge of pending)
    itemRows.get(edge.sourceUid)?.dependents.push({
      uid: edge.targetUid,
      index: edge.index,
    });
  const edges = assignLanes(
    pending.map((edge) => ({ ...edge, from: rowOf.get(edge.sourceUid) ?? 0 })),
  );
  const lanes = edges.reduce((n, edge) => Math.max(n, edge.lane + 1), 0);
  return { rows, edges, lanes };
};
