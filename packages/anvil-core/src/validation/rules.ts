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
import { checkTranslations } from "../document/translations";
import {
  allowedEnableWhenAnswerTypes,
  allowedInitialTypes,
  ANSWER_LIST_ITEM_TYPES,
  isItemType,
  isQuestionType,
  MAX_LENGTH_ITEM_TYPES,
} from "../fhir/constants";
import type {
  QuestionnaireAnswerOption,
  QuestionnaireEnableWhen,
  QuestionnaireItem,
  QuestionnaireItemType,
  ValueType,
} from "../fhir/types";
import { choiceKeys, valuesEqual } from "../fhir/values";
import {
  resolveValueSet,
  valueSetCodings,
  type ValueSet,
} from "../fhir/valueSets";
import { isObject, objectsOf } from "../json";
import { validValue } from "../preview/comparison";
import { cyclicEnablement, enableExpression } from "../preview/logic";
import {
  omittedStartingValues,
  recordedTime,
} from "../preview/startingAnswers";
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
        (answerType === "Time" ?
          recordedTime(o[k]) === ew[answerKey]
        : valuesEqual(answerType, o[k], ew[answerKey]))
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

/** The answer types without an order. */
const UNORDERED_TYPES: readonly ValueType[] = ["Boolean", "String", "Coding"];
const ORDER_OPERATORS: readonly unknown[] = [">", "<", ">=", "<="];

const OBJECT_TYPES: readonly ValueType[] = ["Coding", "Quantity", "Reference"];
const TEMPORAL_TYPES: readonly ValueType[] = ["Date", "DateTime", "Time"];

/** The answer types FHIR R4 allows in a condition. */
const CONDITION_TYPES: readonly ValueType[] = [
  ...UNORDERED_TYPES,
  ...TEMPORAL_TYPES,
  ...OBJECT_TYPES,
  "Decimal",
  "Integer",
];

/** A reason why a condition never has an outcome, and what to change. */
interface Refusal {
  code: string;
  reason: string;
  repair: string;
  severity: "error" | "warning";
}

/** Whether the answer type fits the question; `exists` takes a boolean on every question. */
const misfit = (
  ew: QuestionnaireEnableWhen,
  answerType: ValueType,
  targets: readonly ItemVisit[],
): Refusal[] => {
  const reason = "its answer has a type that does not fit the question";
  if (ew.operator === "exists")
    return answerType === "Boolean" ?
        []
      : [
          {
            code: "que-7",
            severity: "error",
            reason,
            repair: 'The operator "exists" takes answerBoolean.',
          },
        ];
  const target = targets[0]?.item;
  if (!target || !isQuestionType(target.type)) return [];
  const allowed = allowedEnableWhenAnswerTypes(target);
  if (allowed.includes(answerType)) return [];
  return [
    {
      code: "anvil.enableWhen.answer-type",
      reason,
      repair:
        allowed.length > 0 ?
          `Compare it with ${allowed.map((t) => "answer" + t).join(" or ")}.`
        : `This ${target.type} question supports only the operator "exists".`,
      // The guide has another rule for these two.
      severity:
        targets.length > 1 || target.type === "reference" ? "warning" : "error",
    },
  ];
};

/** The member a comparison reads from a Coding or a Quantity. */
const MEMBERS: ReadonlyMap<ValueType, string> = new Map([
  ["Coding", "code"],
  ["Quantity", "value"],
]);

/** What a Coding or Quantity lacks or states that leaves it without a comparison. */
const incomparable = (answerType: ValueType, value: unknown): Refusal[] => {
  if (!isObject(value)) return [];
  const refusals: Refusal[] = [];
  const member = MEMBERS.get(answerType);
  if (member && value[member] === undefined)
    refusals.push({
      code: "anvil.enableWhen.answer-incomplete",
      severity: "error",
      reason: "its answer has no code or value to compare",
      repair: `Add the ${member}.`,
    });
  if (answerType !== "Quantity") return refusals;
  if (value.code !== undefined && !isText(value.system))
    refusals.push({
      code: "anvil.enableWhen.unit-code-without-system",
      severity: "error",
      reason: "its unit has a code but no system",
      repair: "Add the system of the unit.",
    });
  if (value.comparator !== undefined)
    refusals.push({
      code: "anvil.enableWhen.quantity-comparator",
      severity: "error",
      reason: "its quantity has a comparator",
      repair:
        "Remove the comparator and state the comparison with the operator.",
    });
  return refusals;
};

/** Why a condition never has an outcome, in the guide's words and order (`qg-enable-condition-1`). */
const refusalsOf = (
  ew: QuestionnaireEnableWhen,
  answerType: ValueType,
  targets: readonly ItemVisit[],
): Refusal[] => {
  const value: unknown = ew[`answer${answerType}`];
  // The structure check reports a complex value that is not an object.
  if (OBJECT_TYPES.includes(answerType) && !isObject(value)) return [];
  if (
    CONDITION_TYPES.includes(answerType) &&
    !validValue({ type: answerType, value })
  )
    return [
      {
        code: "anvil.enableWhen.answer-unreadable",
        severity: "error",
        reason: "its answer is not a valid value",
        repair:
          TEMPORAL_TYPES.includes(answerType) ?
            "Enter a date or time that exists."
          : `Enter a valid ${answerType}.`,
      },
    ];
  const refusals = misfit(ew, answerType, targets);
  if (
    ORDER_OPERATORS.includes(ew.operator) &&
    UNORDERED_TYPES.includes(answerType)
  )
    refusals.push({
      code: "anvil.enableWhen.answer-unordered",
      severity: "error",
      reason: "its operator needs an order that its answer type does not have",
      repair: 'Use the operator "=" or "!=".',
    });
  return [...refusals, ...incomparable(answerType, value)];
};

/** Findings for {@link refusalsOf}: errors, because Grove refuses such a questionnaire. */
const unevaluableAnswer = (
  v: ItemVisit,
  ew: QuestionnaireEnableWhen,
  path: string,
  answerType: ValueType,
  targets: readonly ItemVisit[],
): ValidationIssue[] => {
  const item = isText(v.item.linkId) ? v.item.linkId : v.path;
  return refusalsOf(ew, answerType, targets).map(
    ({ code, reason, repair, severity }) =>
      itemIssue(
        v,
        severity,
        code,
        `The condition on item '${item}' about question '${ew.question}' cannot be evaluated: ${reason}. ${repair}`,
        path,
      ),
  );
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
  if (typeof ew.question !== "string" || !ew.question) return issues; // reported by the structure check
  // Lists in itemsByLinkId are never empty.
  const targets = ctx.itemsByLinkId.get(ew.question) ?? [];
  const refused =
    answerKey && answerType ?
      unevaluableAnswer(v, ew, `${sub}.${answerKey}`, answerType, targets)
    : [];
  issues.push(...refused);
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
  if (refused.length > 0) return issues;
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
    if (
      (item.type === "choice" || item.type === "open-choice") &&
      !nonEmpty(item.answerOption) &&
      groveRefusesOptions(
        resolveValueSet(ctx.questionnaire, item.answerValueSet),
      )
    ) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "anvil.valueSet.grove-options",
          "Grove cannot open a questionnaire with this answer value set: it reads the options from the first level of the expansion, each with a system and a code, and only when that level is empty from compose, where every include needs a system and listed codes.",
          "answerValueSet",
        ),
      );
    }
  }
  return issues;
};

const hasSystemAndCode = (entry: unknown, codeOnly = false): boolean =>
  isObject(entry) &&
  (codeOnly || (typeof entry.system === "string" && entry.system !== "")) &&
  typeof entry.code === "string" &&
  entry.code !== "";

/**
 * Whether Grove refuses to read the options of an answer value set: from a non-empty first level
 * of its expansion, every entry with a system and a code; else from `compose.include`, each with a
 * system and listed codes.
 */
const groveRefusesOptions = (valueSet: ValueSet | undefined): boolean => {
  if (!valueSet) return false;
  const { expansion } = valueSet;
  // Grove's decoder reads `null` as absent.
  if (expansion != null && !isObject(expansion)) return true;
  const contains = expansion?.contains;
  if (contains != null && !Array.isArray(contains)) return true;
  if (Array.isArray(contains) && contains.length > 0)
    return !contains.every((entry: unknown) => hasSystemAndCode(entry));
  const includes =
    isObject(valueSet.compose) ? valueSet.compose.include : undefined;
  return (
    !Array.isArray(includes) ||
    includes.length === 0 ||
    !includes.every(
      (include: unknown) =>
        isObject(include) &&
        typeof include.system === "string" &&
        include.system !== "" &&
        Array.isArray(include.concept) &&
        include.concept.length > 0 &&
        include.concept.every((concept: unknown) =>
          hasSystemAndCode(concept, true),
        ),
    )
  );
};

/** Starting values that participants do not get, which Preview therefore leaves out, too. */
const checkStartingValues = (ctx: ValidationContext): ValidationIssue[] =>
  ctx.items.flatMap((visit) =>
    omittedStartingValues(visit.item, ctx.questionnaire).map(
      ({ path, message }) =>
        itemIssue(visit, "warning", "anvil.initial.not-used", message, path),
    ),
  );

export const CORE_RULES = [
  checkName,
  checkLinkIds,
  checkItemInvariants,
  checkValues,
  checkStartingValues,
  checkEnableWhen,
  checkUndecidedBranches,
  checkContained,
  checkAuthoring,
  checkTranslations,
];
