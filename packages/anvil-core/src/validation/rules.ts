//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Questionnaire rules: the FHIR R4 invariants (que-0 … que-13) plus checks
 * that catch mistakes FHIR allows but that break forms in practice.
 */
import type { EditorItem } from "../document/model";
import {
  allowedEnableWhenAnswerTypes,
  allowedInitialTypes,
  ANSWER_LIST_ITEM_TYPES,
  isItemType,
  isQuestionType,
  MAX_LENGTH_ITEM_TYPES,
  operatorsForAnswerType,
} from "../fhir/constants";
import type {
  QuestionnaireAnswerOption,
  QuestionnaireEnableWhen,
  QuestionnaireItem,
  QuestionnaireItemType,
  ValueType,
} from "../fhir/types";
import { choiceKeys, valuesEqual } from "../fhir/values";
import { resolveValueSet, valueSetCodings } from "../fhir/valueSets";
import { isObject, objectsOf } from "../json";
import { cyclicEnablement, enableExpression } from "../preview/logic";
import { checkContained } from "./contained";
import {
  itemIssue,
  type ItemVisit,
  type ValidationContext,
  type ValidationIssue,
} from "./types";

const isText = (v: unknown) => typeof v === "string" && v !== "";
const has = (v: unknown) => v !== undefined && v !== null;
const nonEmpty = (v: unknown) => Array.isArray(v) && v.length > 0;

/** que-0: `name` should be usable as a machine identifier. */
const checkName = (ctx: ValidationContext): ValidationIssue[] => {
  const name = ctx.questionnaire.name;
  if (typeof name === "string" && !/^[A-Z]\w{0,254}$/.test(name)) {
    return [
      {
        severity: "warning",
        code: "que-0",
        path: "Questionnaire.name",
        message:
          'Name should be usable as an identifier: start with a capital letter, then letters, digits or "_"',
      },
    ];
  }
  return [];
};

/** que-2: linkIds must be unique. */
const checkLinkIds = (ctx: ValidationContext): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  for (const [linkId, visits] of ctx.itemsByLinkId) {
    if (visits.length < 2) continue;
    for (const v of visits) {
      issues.push(
        itemIssue(
          v,
          "error",
          "que-2",
          `linkId "${linkId}" is used by ${visits.length} items; linkIds must be unique`,
          "linkId",
        ),
      );
    }
  }
  for (const v of ctx.items) {
    if (typeof v.item.linkId === "string" && v.item.linkId.length > 255) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.linkId.length",
          "linkId should be at most 255 characters",
          "linkId",
        ),
      );
    }
  }
  return issues;
};

/** Adds an error to the item being checked. */
type AddIssue = (code: string, message: string, sub?: string) => void;

/** que-1, que-3, que-4, que-5, que-6: what an item of this type can contain. */
const checkItemContent = (
  item: QuestionnaireItem,
  type: QuestionnaireItemType,
  add: AddIssue,
): void => {
  if (type === "group" && !nonEmpty(item.item))
    add("que-1", "A group must contain at least one item");
  if (type === "display" && nonEmpty(item.item))
    add("que-1", "A display item cannot contain nested items", "item");
  if (type === "display" && nonEmpty(item.code))
    add("que-3", "A display item cannot have a code", "code");
  if (nonEmpty(item.answerOption) && has(item.answerValueSet)) {
    add(
      "que-4",
      "Use either answer options or an answer value set, not both",
      "answerOption",
    );
  }
  if (
    (nonEmpty(item.answerOption) || has(item.answerValueSet)) &&
    !ANSWER_LIST_ITEM_TYPES.includes(type)
  ) {
    add(
      "que-5",
      `A ${type} item cannot have answer options or an answer value set`,
      "answerOption",
    );
  }
  if (type === "display" && (has(item.required) || has(item.repeats))) {
    add(
      "que-6",
      "A display item cannot be required or repeating",
      has(item.required) ? "required" : "repeats",
    );
  }
};

/** que-8, que-9, que-10, que-11, que-13: which values and limits an item of this type can have. */
const checkItemValues = (
  item: QuestionnaireItem,
  type: QuestionnaireItemType,
  add: AddIssue,
): void => {
  if ((type === "group" || type === "display") && nonEmpty(item.initial)) {
    add("que-8", `A ${type} item cannot have an initial value`, "initial");
  }
  if (type === "display" && has(item.readOnly))
    add("que-9", "A display item cannot be read-only", "readOnly");
  if (has(item.maxLength) && !MAX_LENGTH_ITEM_TYPES.includes(type)) {
    add(
      "que-10",
      `Maximum length cannot be set on a ${type} item`,
      "maxLength",
    );
  }
  if (nonEmpty(item.answerOption) && nonEmpty(item.initial)) {
    add(
      "que-11",
      'An item with answer options marks defaults with "initially selected", not initial values',
      "initial",
    );
  }
  if (
    item.repeats !== true &&
    Array.isArray(item.initial) &&
    item.initial.length > 1
  ) {
    add(
      "que-13",
      "Only repeating items can have more than one initial value",
      "initial",
    );
  }
};

/** que-1, que-3, que-4, que-5, que-6, que-8, que-9, que-10, que-11, que-13. */
const checkItemInvariants = (ctx: ValidationContext): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    const { item } = v;
    const type = item.type;
    if (!isItemType(type)) continue; // reported by the structure check
    const add: AddIssue = (code, message, sub = "") =>
      issues.push(itemIssue(v, "error", code, message, sub));
    checkItemContent(item, type, add);
    checkItemValues(item, type, add);
  }
  return issues;
};

/** Initial values whose type the item's type does not allow. */
const checkInitialTypes = (
  v: ItemVisit,
  type: QuestionnaireItemType,
  issues: ValidationIssue[],
): void => {
  const { item } = v;
  const allowed = allowedInitialTypes(type);
  // Imported JSON: the entries are not guaranteed to be objects.
  const initials: unknown[] = Array.isArray(item.initial) ? item.initial : [];
  for (const [i, init] of initials.entries()) {
    if (!isObject(init)) continue;
    for (const key of choiceKeys(init, "value")) {
      const t = key.slice(5) as ValueType;
      if (!allowed.includes(t)) {
        issues.push(
          itemIssue(
            v,
            "error",
            "anvil.initial.type",
            `A ${type} item cannot have a value${t} initial value`,
            `initial[${i}].${key}`,
          ),
        );
      }
    }
  }
};

/** Answer options of the wrong type, without a code, or repeated. */
const checkAnswerOptions = (
  v: ItemVisit,
  type: QuestionnaireItemType,
  issues: ValidationIssue[],
): void => {
  const { item } = v;
  const options: unknown[] =
    Array.isArray(item.answerOption) ? item.answerOption : [];
  const seen: Array<{ type: string; value: unknown }> = [];
  for (const [i, opt] of options.entries()) {
    if (!isObject(opt)) continue;
    const key = choiceKeys(opt, "value")[0];
    if (!key) continue;
    const t = key.slice(5);
    const value = opt[key];
    if (type !== "choice" && type !== "open-choice") {
      const expected = allowedInitialTypes(type);
      if (!expected.includes(t as ValueType)) {
        issues.push(
          itemIssue(
            v,
            "error",
            "anvil.answerOption.type",
            `Answer options of a ${type} item cannot be value${t}`,
            `answerOption[${i}].${key}`,
          ),
        );
      }
    }
    if (t === "Coding" && !(isObject(value) && value.code)) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.answerOption.code",
          "Answer option has no code",
          `answerOption[${i}].valueCoding`,
        ),
      );
    }
    if (seen.some((s) => s.type === t && valuesEqual(t, s.value, value))) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.answerOption.duplicate",
          "Duplicate answer option",
          `answerOption[${i}]`,
        ),
      );
    }
    seen.push({ type: t, value });
  }
};

/** Only repeating items can have more than one initially selected option. */
const checkInitiallySelected = (
  v: ItemVisit,
  issues: ValidationIssue[],
): void => {
  const { item } = v;
  const options: unknown[] =
    Array.isArray(item.answerOption) ? item.answerOption : [];
  if (options.length > 1 && item.repeats !== true) {
    const selected = objectsOf<{ initialSelected?: unknown }>(options).filter(
      (o) => o.initialSelected === true,
    ).length;
    if (selected > 1) {
      issues.push(
        itemIssue(
          v,
          "error",
          "anvil.answerOption.initialSelected",
          "Only repeating items can have more than one initially selected option",
          "answerOption",
        ),
      );
    }
  }
};

/** Type checks for initial values and answer options. */
const checkValues = (ctx: ValidationContext): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    const type = v.item.type;
    if (!isItemType(type) || !isQuestionType(type)) continue;
    checkInitialTypes(v, type, issues);
    checkAnswerOptions(v, type, issues);
    checkInitiallySelected(v, issues);
  }
  return issues;
};

/** Whether the answer an `=` or `!=` condition compares with is one the target question offers. */
const checkConditionAnswer = (
  ctx: ValidationContext,
  v: ItemVisit,
  ew: QuestionnaireEnableWhen,
  sub: string,
  target: QuestionnaireItem,
  answerKey: string,
  answerType: ValueType,
): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  const options = objectsOf<QuestionnaireAnswerOption>(target.answerOption);
  if (
    options.length > 0 &&
    target.type === "choice" &&
    (ew.operator === "=" || ew.operator === "!=")
  ) {
    const match = options.some((o) => {
      const k = choiceKeys(o, "value")[0];
      return (
        k?.slice(5) === answerType &&
        valuesEqual(answerType, o[k], ew[answerKey])
      );
    });
    if (!match) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.enableWhen.no-such-option",
          `The answer is not one of "${ew.question}"'s answer options`,
          `${sub}.${answerKey}`,
        ),
      );
    }
  }
  const valueSet =
    target.type === "choice" && options.length === 0 ?
      resolveValueSet(ctx.questionnaire, target.answerValueSet)
    : undefined;
  const codes = valueSet ? valueSetCodings(valueSet) : [];
  if (codes.length > 0 && (ew.operator === "=" || ew.operator === "!=")) {
    const match =
      answerType === "Coding" &&
      codes.some((c) => valuesEqual("Coding", c, ew.answerCoding));
    if (!match) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.enableWhen.no-such-option",
          `The answer is not in "${ew.question}"'s value set ${String(target.answerValueSet)}`,
          `${sub}.${answerKey}`,
        ),
      );
    }
  }
  return issues;
};

const existsOn = (
  item: QuestionnaireItem,
  question: string,
  answered: boolean,
): boolean =>
  objectsOf<QuestionnaireEnableWhen>(item.enableWhen).some(
    (ew) =>
      ew.question === question &&
      ew.operator === "exists" &&
      ew.answerBoolean === answered,
  );

/**
 * Whether the item or an enclosing item already decides what happens without an answer to
 * `question`: it requires an answer, or it has an `exists` false condition on the question.
 */
const handlesNoAnswer = (
  ctx: ValidationContext,
  v: ItemVisit,
  question: string,
): boolean => {
  const handles = (item: QuestionnaireItem) =>
    existsOn(item, question, false) ||
    (existsOn(item, question, true) &&
      (item.enableBehavior === "all" ||
        (Array.isArray(item.enableWhen) && item.enableWhen.length === 1)));
  let level: unknown = ctx.questionnaire.item;
  for (const index of v.itemPath.slice(0, -1)) {
    const ancestor: unknown = Array.isArray(level) ? level[index] : undefined;
    if (!isObject<QuestionnaireItem>(ancestor)) break;
    if (handles(ancestor)) return true;
    level = ancestor.item;
  }
  return handles(v.item);
};

/** The option types besides Coding that a choice question's conditions may name; these only warn. */
const OTHER_OPTION_TYPES: readonly ValueType[] = [
  "String",
  "Integer",
  "Date",
  "Time",
];

const MISFIT = "its answer type does not fit the question";

/** Why a condition cannot be evaluated, in the words Grove uses, and what to change. */
const unevaluable = (
  v: ItemVisit,
  { question }: QuestionnaireEnableWhen,
  reason: string,
  repair: string,
) =>
  `The condition on item '${isText(v.item.linkId) ? v.item.linkId : v.path}' about question '${question}' cannot be evaluated: ${reason}. ${repair}`;

/**
 * Answers that leave a condition without an outcome. They are errors, because Grove refuses such a
 * questionnaire, except where the guide has another rule or none: on a shared linkId, on a
 * reference question, and for the option types of a choice question other than Coding.
 */
const unevaluableAnswer = (
  v: ItemVisit,
  ew: QuestionnaireEnableWhen,
  path: string,
  type: QuestionnaireItemType,
  shared: boolean,
  answerType: ValueType,
): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  const report = (
    code: string,
    reason: string,
    repair: string,
    refused = true,
  ) =>
    issues.push(
      itemIssue(
        v,
        refused && !shared && type !== "reference" ? "error" : "warning",
        `anvil.enableWhen.${code}`,
        unevaluable(v, ew, reason, repair),
        path,
      ),
    );
  const allowed = allowedEnableWhenAnswerTypes(type);
  if (!allowed.includes(answerType))
    report(
      "answer-type",
      MISFIT,
      allowed.length > 0 ?
        `Compare it with ${allowed.map((t) => "answer" + t).join(" or ")}.`
      : `A ${type} question supports only the operator "exists".`,
      !(
        (type === "choice" || type === "open-choice") &&
        OTHER_OPTION_TYPES.includes(answerType)
      ),
    );
  const quantity: unknown = ew.answerQuantity;
  if (answerType === "Quantity" && isObject(quantity)) {
    if (isText(quantity.code) && !isText(quantity.system))
      report(
        "unit-code-without-system",
        "its quantity has a unit code without a system",
        "Add the system of the unit.",
      );
    if (quantity.comparator !== undefined)
      report(
        "quantity-comparator",
        "its quantity has a comparator",
        "Remove the comparator and state the comparison with the operator.",
      );
  }
  return issues;
};

/** que-7 and the checks of what one enableWhen condition refers to and compares with. */
const checkCondition = (
  ctx: ValidationContext,
  v: ItemVisit,
  ew: QuestionnaireEnableWhen,
  sub: string,
): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  const answerKey = choiceKeys(ew, "answer")[0];
  const answerType = answerKey?.slice("answer".length) as ValueType | undefined;
  if (ew.operator === "exists" && answerKey && answerKey !== "answerBoolean") {
    issues.push(
      itemIssue(
        v,
        "error",
        "que-7",
        unevaluable(
          v,
          ew,
          MISFIT,
          'The operator "exists" takes answerBoolean.',
        ),
        `${sub}.${answerKey}`,
      ),
    );
  }
  if (typeof ew.question !== "string" || !ew.question) return issues; // reported by the structure check
  // Lists in itemsByLinkId are never empty.
  const targets = ctx.itemsByLinkId.get(ew.question) ?? [];
  const [targetVisit] = targets;
  const target = targetVisit?.item;
  if (!targetVisit || !target) {
    issues.push(
      itemIssue(
        v,
        "error",
        "anvil.enableWhen.unknown-question",
        `Condition refers to "${ew.question}", which is not a linkId in this questionnaire`,
        `${sub}.question`,
      ),
    );
    return issues;
  }
  if (target === v.item) {
    issues.push(
      itemIssue(
        v,
        "warning",
        "anvil.enableWhen.self",
        "Condition refers to the item itself",
        `${sub}.question`,
      ),
    );
  }
  if (!isQuestionType(target.type)) {
    issues.push(
      itemIssue(
        v,
        "error",
        "anvil.enableWhen.not-a-question",
        `Condition refers to "${ew.question}", a ${target.type} item that has no answer`,
        `${sub}.question`,
      ),
    );
    return issues;
  }
  if (!answerKey || !answerType || ew.operator === "exists") return issues;
  const refused = unevaluableAnswer(
    v,
    ew,
    `${sub}.${answerKey}`,
    target.type,
    targets.length > 1,
    answerType,
  );
  if (refused.length > 0) return [...issues, ...refused];
  if (!operatorsForAnswerType(answerType).includes(ew.operator)) {
    issues.push(
      itemIssue(
        v,
        "warning",
        "anvil.enableWhen.operator",
        `Operator "${ew.operator}" cannot compare ${answerType} values`,
        `${sub}.operator`,
      ),
    );
  }
  issues.push(
    ...checkConditionAnswer(ctx, v, ew, sub, target, answerKey, answerType),
  );
  // A self-reference, a duplicate linkId, or a source in a dependency cycle has its own finding.
  if (
    ew.operator === "!=" &&
    target !== v.item &&
    targets.length === 1 &&
    !enablementCycles(ctx).has(targetVisit.itemPath.join(".")) &&
    !handlesNoAnswer(ctx, v, ew.question)
  ) {
    issues.push(
      itemIssue(
        v,
        "info",
        "anvil.enableWhen.not-equal-unanswered",
        `"!=" also holds while "${ew.question}" is unanswered; to wait for an answer, also require that it exists and set enableBehavior to "all"`,
        `${sub}.operator`,
      ),
    );
  }
  return issues;
};

const cyclesByContext = new WeakMap<ValidationContext, Set<string>>();

/** The item paths, joined with ".", of the items whose enablement depends on itself. */
const enablementCycles = (ctx: ValidationContext): Set<string> => {
  const known = cyclesByContext.get(ctx);
  if (known) return known;
  const roots: EditorItem[] = [];
  const byPath = new Map<string, EditorItem>();
  for (const visit of ctx.items) {
    const uid = visit.itemPath.join(".");
    const item = { uid, data: visit.item, children: [] };
    byPath.set(uid, item);
    const parent = byPath.get(visit.itemPath.slice(0, -1).join("."));
    (parent?.children ?? roots).push(item);
  }
  const cycles = cyclicEnablement(roots);
  cyclesByContext.set(ctx, cycles);
  return cycles;
};

/** que-7, que-12, and enableWhen references. */
const checkEnableWhen = (ctx: ValidationContext): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    // Imported JSON: the entries are not guaranteed to be objects.
    const conditions: unknown[] =
      Array.isArray(v.item.enableWhen) ? v.item.enableWhen : [];
    if (conditions.length > 1 && !has(v.item.enableBehavior)) {
      issues.push(
        itemIssue(
          v,
          "error",
          "que-12",
          "With more than one condition, choose whether all or any must hold",
          "enableBehavior",
        ),
      );
    }
    for (const [i, ew] of conditions.entries()) {
      if (!isObject<QuestionnaireEnableWhen>(ew)) continue;
      issues.push(...checkCondition(ctx, v, ew, `enableWhen[${i}]`));
    }
  }
  return issues;
};

/** Branches the preview cannot evaluate, also available after an edit invalidates host findings. */
const checkUndecidedBranches = (ctx: ValidationContext): ValidationIssue[] => {
  const cycles = enablementCycles(ctx);
  return ctx.items.flatMap((visit) => {
    const issues: ValidationIssue[] = [];
    if (cycles.has(visit.itemPath.join(".")))
      issues.push(
        itemIssue(
          visit,
          "error",
          "anvil.enableWhen.dependency-cycle",
          "This item’s visibility depends on itself.",
        ),
      );
    if (enableExpression(visit.item))
      issues.push(
        itemIssue(
          visit,
          "info",
          "anvil.enableWhen.expression-unevaluated",
          "Preview cannot evaluate this enableWhenExpression.",
        ),
      );
    return issues;
  });
};

/** Things that are valid FHIR but almost certainly mistakes. */
const checkAuthoring = (ctx: ValidationContext): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  if (ctx.items.length === 0) {
    issues.push({
      severity: "info",
      code: "anvil.empty",
      path: "Questionnaire.item",
      message: "The questionnaire has no items yet",
    });
  }
  for (const v of ctx.items) {
    const { item } = v;
    if (isQuestionType(item.type) && !item.text) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.item.no-text",
          "Question has no text",
          "text",
        ),
      );
    }
    if (item.type === "display" && !item.text) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.item.no-text",
          "Display item has no text",
          "text",
        ),
      );
    }
    if (
      (item.type === "choice" || item.type === "open-choice") &&
      !nonEmpty(item.answerOption) &&
      !has(item.answerValueSet)
    ) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.choice.no-options",
          "Choice question has no answer options or answer value set",
          "answerOption",
        ),
      );
    }
  }
  return issues;
};

export const CORE_RULES = [
  checkName,
  checkLinkIds,
  checkItemInvariants,
  checkValues,
  checkEnableWhen,
  checkUndecidedBranches,
  checkContained,
  checkAuthoring,
];
