//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { defined } from "../assert";
import {
  allowedEnableWhenAnswerTypes,
  ENABLE_WHEN_ANSWER_TYPES,
  isItemType,
  isQuestionType,
} from "../fhir/constants";
import { getExtensions } from "../fhir/extensions";
import type {
  EnableWhenOperator,
  QuestionnaireEnableWhen,
  ValueType,
} from "../fhir/types";
import {
  formatValue,
  getChoice,
  hasCodedQuantityUnit,
  hasPartialQuantityUnit,
  valuesEqual,
} from "../fhir/values";
import { resolveValueSet, valueSetCodings } from "../fhir/valueSets";
import { isObject, objectsOf } from "../json";
import type { PreviewAnswer } from "../plugins/types";
import {
  combine,
  answerOutcome,
  expectedAnswer,
  isValidPreviewTemporalValue,
  matchesQuestion,
  validValue,
} from "../preview/comparison";
import {
  cyclicEnablement,
  enableExpression,
  hasUnevaluatedExpression,
  initialAnswers,
  invalidBehavior,
  outcomeForAnswer,
} from "../preview/logic";
import {
  hasCodedUnits,
  UCUM_SYSTEM,
  UNIT_URL,
  unitChoices,
  unitCoding,
  unitOptions,
} from "../standard/units";
import type { EditorDocument, EditorItem } from "./model";
import { walkItems } from "./tree";

/**
 * What a condition refers to: an earlier question (`ok`), no item at all (`missing`),
 * a group or display item (`not-a-question`), the item itself (`self`), or an item that
 * comes after the item in document order (`later`).
 */
export type FlowConditionStatus =
  "ok" | "missing" | "ambiguous" | "not-a-question" | "self" | "later";

/**
 * Why a resolved condition may not read or match what its author expects: the question can
 * belong to another instance of a repeating item (`other-instance`), the expected coding
 * or the unit of its quantity has no system and so matches only a coding or unit without one
 * (`no-system`), or the comparison has no outcome for some answer the question can have, which Preview leaves open (`open`).
 */
export type FlowConditionWarning = "other-instance" | "no-system" | "open";

/**
 * What an item's definition leaves open: it has no unique linkId (`link-id`) or no FHIR type
 * (`type`), a coding among its answer options, value set codes, units or starting answers has
 * no system (`option-system`), or the item has an expression, which Flow does not evaluate
 * (`expression`).
 */
export type FlowItemWarning =
  "link-id" | "type" | "option-system" | "expression";

/** One enableWhen condition of an item. */
export interface FlowCondition {
  /** Index in the item's `enableWhen`. */
  index: number;
  /** The linkId the condition refers to; empty when it has none. */
  question: string;
  operator: EnableWhenOperator | undefined;
  /** The answer it compares with, formatted for reading; undefined for `exists` or no answer. */
  answer: string | undefined;
  /**
   * The answer has a type that enableWhen does not allow, or a value that cannot be read as its
   * type; `answer` is then undefined.
   */
  answerUnreadable: boolean;
  /**
   * The strings a reader sees for a coded answer or a string, from the answer option it matches
   * and from the condition itself, each with its FHIR JSON element (`_display`, `_valueString`
   * or `_answerString`), which holds its translations.
   * Empty for a UCUM code, whose display is the same in every language.
   */
  answerTexts: Array<{ text: string; element: unknown }>;
  /** Expected code of a coded answer. */
  answerCode: string | undefined;
  /** For `exists`: whether the question must be answered (true) or unanswered (false). */
  answered: boolean | undefined;
  /** The unique item the condition refers to. */
  sourceUid: string | undefined;
  status: FlowConditionStatus;
  /** False when the condition is malformed or compares values that its question cannot have. */
  evaluated: boolean;
  warnings: FlowConditionWarning[];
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
  warnings: FlowItemWarning[];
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
  /**
   * False when Flow cannot vouch for the whole questionnaire: a cycle, a condition that cannot
   * be evaluated, a warning on an item or condition, or an expression at the root.
   */
  complete: boolean;
  /** The questionnaire itself, outside its items, has an expression, which Flow does not evaluate. */
  rootExpression: boolean;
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
const answerOf = (
  condition: QuestionnaireEnableWhen,
  source: EditorItem | undefined,
): Pick<
  FlowCondition,
  "answer" | "answerUnreadable" | "answerCode" | "answerTexts"
> => {
  const none = {
    answer: undefined,
    answerUnreadable: false,
    answerCode: undefined,
    answerTexts: [],
  };
  const answer = getChoice(condition, "answer");
  if (!answer || condition.operator === "exists") return none;
  if (
    !ENABLE_WHEN_ANSWER_TYPES.includes(answer.type as ValueType) ||
    !validValue(answer) ||
    (isObject(answer.value) && formatValue(answer.type, answer.value) === "")
  )
    return { ...none, answerUnreadable: true };
  const options =
    Array.isArray(source?.data.answerOption) ? source.data.answerOption : [];
  const option = options.find((o) => {
    const value = getChoice(o, "value");
    return (
      value?.type === answer.type &&
      valuesEqual(answer.type, value.value, answer.value)
    );
  });
  const textsIn = (holders: unknown[], member: string) =>
    holders.flatMap((holder) => {
      const text = isObject(holder) ? holder[member] : undefined;
      return isObject(holder) && typeof text === "string" && text ?
          [{ text, element: holder[`_${member}`] }]
        : [];
    });
  if (answer.type === "Coding" && isObject(answer.value)) {
    const answerTexts = textsIn(
      [answer.value, getChoice(option, "value")?.value],
      "display",
    );
    const code =
      typeof answer.value.code === "string" ? answer.value.code : undefined;
    return {
      ...none,
      answer: formatValue("Coding", { code, display: answerTexts[0]?.text }),
      answerCode: code,
      answerTexts: answer.value.system === UCUM_SYSTEM ? [] : answerTexts,
    };
  }
  const text = formatValue(answer.type, answer.value);
  return {
    ...none,
    answer: answer.type === "String" ? `“${text}”` : text,
    answerTexts:
      answer.type === "String" ?
        [
          ...textsIn([option], "valueString"),
          ...textsIn([condition], "answerString"),
        ]
      : [],
  };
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

/** A condition's question can be read from another instance of a repeating group or question. */
const readsOtherInstance = (
  item: EditorItem,
  source: EditorItem,
  parents: ReadonlyMap<string, EditorItem | null>,
  order: ReadonlyMap<string, number>,
): boolean => {
  const withAncestors = (start: EditorItem) => {
    const out: EditorItem[] = [];
    for (
      let at: EditorItem | null | undefined = start;
      at;
      at = parents.get(at.uid)
    )
      out.push(at);
    return out;
  };
  const scope = withAncestors(item);
  const [, ...containers] = withAncestors(source);
  if (scope.includes(source) || containers.includes(item)) return false;
  const repeating = ({ data }: EditorItem) =>
    data.type !== "display" && data.repeats === true;
  const shared = containers.findIndex((ancestor) => scope.includes(ancestor));
  const own = shared < 0 ? containers : containers.slice(0, shared);
  // A later question in a shared instance is read from the instance before.
  return (
    own.some(repeating) ||
    (shared >= 0 &&
      (order.get(source.uid) ?? 0) > (order.get(item.uid) ?? 0) &&
      containers.slice(shared).some(repeating))
  );
};

/** A Coding without a system to compare: none, an empty one, or one that is not a string. */
const lacksSystem = ({ type, value }: { type: string; value: unknown }) =>
  type === "Coding" &&
  isObject(value) &&
  (typeof value.system !== "string" || value.system.trim() === "");

const warningsOf = (
  condition: QuestionnaireEnableWhen,
  item: EditorItem,
  source: EditorItem | undefined,
  tree: {
    parents: ReadonlyMap<string, EditorItem | null>;
    order: ReadonlyMap<string, number>;
    root: EditorDocument["root"];
  },
  open: boolean,
): FlowConditionWarning[] => {
  const warnings: FlowConditionWarning[] = [];
  if (source && readsOtherInstance(item, source, tree.parents, tree.order))
    warnings.push("other-instance");
  const answer = getChoice(condition, "answer");
  // A quantity without a coded unit matches no answer in a coded unit.
  const uncodedUnit =
    answer?.type === "Quantity" &&
    source !== undefined &&
    hasCodedUnits(source.data, tree.root) &&
    isObject(answer.value) &&
    !hasCodedQuantityUnit(answer.value);
  if (answer && (lacksSystem(answer) || uncodedUnit))
    warnings.push("no-system");
  if (open) warnings.push("open");
  return warnings;
};

/** Every entry of the item's enableWhen has a row, and the item says how they combine. */
const hasReadableConditions = (item: EditorItem): boolean => {
  const { enableWhen } = item.data;
  if (enableWhen === undefined) return true;
  return (
    Array.isArray(enableWhen) &&
    rawConditions(item).length === enableWhen.length &&
    !invalidBehavior(item.data)
  );
};

/** Whether the JSON holds a valueExpression at any depth, read without recursion. */
const holdsExpression = (value: unknown): boolean => {
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const next = pending.pop();
    if (Array.isArray(next)) for (const member of next) pending.push(member);
    else if (isObject(next)) {
      if (next.valueExpression !== undefined) return true;
      for (const member of Object.values(next)) pending.push(member);
    }
  }
  return false;
};

const itemWarningsOf = (
  { data }: EditorItem,
  hasOwnLinkId: boolean,
  doc: EditorDocument,
): FlowItemWarning[] => {
  const { root } = doc;
  // The authored unit codings, also those the unit control leaves out as malformed.
  const units = [
    ...[
      ...getExtensions(data, UNIT_URL),
      ...unitOptions(data).map(({ ext }) => ext),
    ].map(unitCoding),
    ...unitChoices(data, doc),
  ].map((value) => ({ type: "Coding", value }));
  const warnings: Array<[FlowItemWarning, boolean]> = [
    ["link-id", !hasOwnLinkId],
    ["type", !isItemType(data.type)],
    [
      "option-system",
      [
        ...optionAnswers(data, root),
        ...startingAnswers(data, root),
        ...units,
      ].some(lacksSystem),
    ],
    ["expression", holdsExpression(data) || hasUnevaluatedExpression(data)],
  ];
  return warnings.flatMap(([warning, found]) => (found ? [warning] : []));
};

/** The row leaves nothing open: no cycle, warning or unreadable condition. */
const isDecided = (row: FlowRow): boolean =>
  row.kind === "item" ?
    !row.cyclic &&
    !row.unresolved &&
    row.warnings.length === 0 &&
    hasReadableConditions(row.item)
  : row.condition.evaluated && row.condition.warnings.length === 0;

/** The values of an item's answer options, or else the codes Preview offers from its value set. */
const optionAnswers = (
  data: EditorItem["data"],
  root: EditorDocument["root"],
): PreviewAnswer[] => {
  const own = objectsOf<object>(data.answerOption).flatMap((option) => {
    const value = getChoice(option, "value");
    return value ? [{ type: value.type, value: value.value }] : [];
  });
  if (own.length > 0) return own;
  const valueSet = resolveValueSet(root, data.answerValueSet);
  return (valueSet ? valueSetCodings(valueSet) : []).map((value) => ({
    type: "Coding",
    value,
  }));
};

/** The answers Preview starts a question with: one, unless it repeats. */
const startingAnswers = (
  data: EditorItem["data"],
  root: EditorDocument["root"],
): PreviewAnswer[] => {
  const answers = initialAnswers(data, root);
  return data.repeats === true ? answers : answers.slice(0, 1);
};

/**
 * Entries of a temporal value at a coarser and a finer precision than its own, which Preview
 * accepts as typed: the year, and a full date, time or a fraction of a second.
 */
const otherPrecisions = ({ type, value }: PreviewAnswer): unknown[] => {
  if (typeof value !== "string") return [value];
  const day = (date: string) => (date + "-01-01").slice(0, 10);
  let probes = [value];
  if (type === "Date") probes = [value.slice(0, 4), day(value)];
  if (type === "Time") probes = [value.slice(0, 8), `${value.slice(0, 8)}.5`];
  if (type === "DateTime")
    probes = [value.slice(0, 4), `${day(value)}T00:00:00Z`];
  // Only values Preview accepts, so no fraction of a leap second.
  return type === "Date" || type === "DateTime" || type === "Time" ?
      probes.filter((probe) => isValidPreviewTemporalValue(type, probe))
    : probes;
};

/**
 * Answers a participant can enter in a question without options that come closest to the
 * expected value: the value at other precisions, or the number in each unit.
 */
const entryAnswers = (
  source: EditorItem,
  expected: PreviewAnswer,
  doc: EditorDocument,
): PreviewAnswer[] => {
  const { type, answerOption } = source.data;
  if (type === "choice" || type === "open-choice") return [];
  if (expected.type !== "Quantity" || !isObject(expected.value))
    // A question with options of its own offers them instead of an entry.
    return objectsOf(answerOption).length > 0 ?
        []
      : otherPrecisions(expected).map((value) => ({
          type: expected.type,
          value,
        }));
  const { value } = expected.value;
  const codes = unitChoices(source.data, doc).map(({ code }) => code);
  return (codes.length > 0 ? codes : [undefined]).map((code) => ({
    type: "Quantity",
    value: { value, ...(code !== undefined && { code }) },
  }));
};

/** Whether the comparison has no outcome for some answer the question can have, as Preview compares it. */
const leavesOpen = (
  source: EditorItem,
  operator: EnableWhenOperator,
  expected: PreviewAnswer,
  doc: EditorDocument,
): boolean => {
  const { answerValueSet } = source.data;
  // Grove may record a code of a value set that is not contained differently, as Preview says.
  if (
    operator !== "exists" &&
    typeof answerValueSet === "string" &&
    objectsOf(source.data.answerOption).length === 0 &&
    !resolveValueSet(doc.root, answerValueSet)
  )
    return true;
  const answerTypes = allowedEnableWhenAnswerTypes(source.data);
  return [
    ...optionAnswers(source.data, doc.root),
    ...startingAnswers(source.data, doc.root),
    ...entryAnswers(source, expected, doc),
  ].some(
    (answer) =>
      outcomeForAnswer(
        source.data,
        operator,
        expected,
        answer,
        doc.root,
        answerTypes,
      ) === undefined,
  );
};

/** Inline options and starting answers can rule out a comparison that free text does not meet either. */
const optionsAllow = (
  source: EditorItem,
  operator: EnableWhenOperator,
  expected: NonNullable<ReturnType<typeof expectedAnswer>>,
  root: EditorDocument["root"],
): boolean => {
  const { type, answerOption, answerValueSet } = source.data;
  if (
    !(
      type === "choice" ||
      (type === "open-choice" && expected.type !== "String")
    ) ||
    answerValueSet ||
    !Array.isArray(answerOption) ||
    answerOption.length === 0
  )
    return true;
  const answerTypes = allowedEnableWhenAnswerTypes(source.data);
  const allows = (answer: PreviewAnswer) =>
    outcomeForAnswer(
      source.data,
      operator,
      expected,
      answer,
      root,
      answerTypes,
    ) !== false;
  return (
    answerOption.some((option) => !getChoice(option, "value")) ||
    [
      ...optionAnswers(source.data, root),
      ...startingAnswers(source.data, root),
    ].some(allows)
  );
};

const flowRule = (
  condition: unknown,
  sourcesOf: (condition: QuestionnaireEnableWhen) => readonly EditorItem[],
  root: EditorDocument["root"],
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
    !matchesQuestion(operator, expected, source.data)
  )
    return undefined;
  const withoutAnswers = answerOutcome(operator, expected, []);
  return {
    source,
    expected,
    withAnswers:
      // The question can stay unanswered, whatever options it has.
      (withoutAnswers === true ||
        operator === "exists" ||
        optionsAllow(source, operator, expected, root)) &&
      (operator === "=" ?
        !(
          expected.type === "Quantity" &&
          isObject(expected.value) &&
          hasPartialQuantityUnit(expected.value)
        )
      : !uncodedOrder(operator, expected)),
    withoutAnswers,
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

/** The enableWhenExpression that gates an item. */
const gateExpression = (item: EditorItem) => enableExpression(item.data);

const classifyReachability = (
  all: readonly EditorItem[],
  parents: ReadonlyMap<string, EditorItem | null>,
  sourcesOf: (condition: QuestionnaireEnableWhen) => readonly EditorItem[],
  cyclic: ReadonlySet<string>,
  root: EditorDocument["root"],
) => {
  const rules = new Map(
    all.map((item) => {
      const { enableWhen } = item.data;
      const valid = enableWhen === undefined || Array.isArray(enableWhen);
      const conditions: unknown[] = Array.isArray(enableWhen) ? enableWhen : [];
      if (!valid || invalidBehavior(item.data)) return [item.uid, undefined];
      return [item.uid, conditions.map((c) => flowRule(c, sourcesOf, root))];
    }),
  );

  const settled = new Map<string, boolean>();
  const resolve = (rule: ReturnType<typeof flowRule>): boolean | undefined => {
    if (!rule) return undefined;
    const source = settled.get(rule.source.uid);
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
    if (cyclic.has(item.uid) || gateExpression(item) || !conditions)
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
    if (gateExpression(item) || (parent && expressionGates.has(parent.uid)))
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
  const reachability = classifyReachability(
    all,
    parents,
    sourcesOf,
    cyclic,
    doc.root,
  );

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
      expression: gateExpression(item) !== undefined,
      unresolved: !reachability.has(item.uid) && !cyclic.has(item.uid),
      ancestorExpression:
        expressionGates.has(item.uid) && !gateExpression(item),
      warnings: itemWarningsOf(
        item,
        // A blank linkId shows no identifier.
        typeof item.data.linkId === "string" &&
          item.data.linkId.trim() !== "" &&
          byLinkId.get(item.data.linkId)?.length === 1,
        doc,
      ),
      dependents: [],
    };
    rowOf.set(item.uid, rows.length);
    itemRows.set(item.uid, row);
    rows.push(row);
    for (const [index, ew] of rawConditions(item)) {
      const sources = sourcesOf(ew);
      const source = sources.length === 1 ? sources[0] : undefined;
      const rule = flowRule(ew, sourcesOf, doc.root);
      const condition: FlowCondition = {
        index,
        question: typeof ew.question === "string" ? ew.question : "",
        operator: OPERATORS.includes(ew.operator) ? ew.operator : undefined,
        ...answerOf(ew, source),
        answered:
          ew.operator === "exists" ? ew.answerBoolean !== false : undefined,
        sourceUid: source?.uid,
        status:
          sources.length > 1 ? "ambiguous" : statusOf(item, source, order),
        evaluated: rule !== undefined,
        warnings: warningsOf(
          ew,
          item,
          source,
          { parents, order, root: doc.root },
          rule !== undefined &&
            leavesOpen(rule.source, ew.operator, rule.expected, doc),
        ),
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
  const rootExpression = holdsExpression({
    ...doc.root,
    contained: undefined,
  });
  const complete = !rootExpression && rows.every(isDecided);
  return { rows, edges, lanes, complete, rootExpression };
};
