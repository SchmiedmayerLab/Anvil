//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  allowedEnableWhenAnswerTypes,
  ITEM_TYPE_VALUE_TYPE,
  isQuestionType,
  operatorsForAnswerType,
} from "../fhir/constants";
import type {
  EnableWhenOperator,
  QuestionnaireEnableWhen,
  QuestionnaireItem,
  ValueType,
} from "../fhir/types";
import {
  FHIR_PATTERNS,
  hasCodedQuantityUnit,
  hasPartialQuantityUnit,
  quantityUnitsMatch,
} from "../fhir/values";
import { compareDecimalText, isObject } from "../json";
import type { PreviewAnswer } from "../plugins/types";

type Truth = boolean | undefined;

/** The outcome of a comparison: true, false, or `undefined` where it is unknown. */

const temporalPatterns: ReadonlyMap<string, RegExp> = new Map([
  ["Date", FHIR_PATTERNS.date],
  ["DateTime", FHIR_PATTERNS.dateTime],
  ["Time", FHIR_PATTERNS.time],
]);
const numeric = (type: string) => type === "Integer" || type === "Decimal";
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export const isValidPreviewIntegerValue = (value: unknown): value is number =>
  finite(value) &&
  Number.isInteger(value) &&
  value >= -2147483648 &&
  value <= 2147483647;

interface Clock {
  seconds: number;
  fraction: string;
  leapSecond: boolean;
}

type Temporal = { date: string } | Clock;

/**
 * The exact order of an answer and a condition value: an answer at its shortest JavaScript
 * spelling, and the condition as its source spells it, where that is known.
 */
const exactOrder = (answer: number, expected: number, text?: string): number =>
  compareDecimalText(String(answer), text ?? String(expected)) ??
  order(answer, expected);

const order = <T extends number | string>(a: T, b: T): number => {
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

const datePart = (value: string): string | undefined => {
  const full = value + "-01-01".slice(0, 10 - value.length);
  const date = new Date(full + "T00:00:00Z");
  if (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === full
  )
    return value;
  return undefined;
};

const clock = (value: string): Clock | undefined => {
  const [clockPart, fraction = "", extra] = value.split(".");
  if (
    !clockPart ||
    extra !== undefined ||
    (value.includes(".") && !/^\d+$/.test(fraction))
  )
    return;
  const match = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d|60)$/.exec(clockPart);
  if (!match) return;
  const leapSecond = match[3] === "60";
  if (leapSecond && fraction) return;
  return {
    seconds: Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]),
    // A fraction keeps the precision it is written with: `12:00:00` is the whole second.
    fraction,
    leapSecond,
  };
};

const zoneOffset = (zone: string): number | undefined => {
  if (zone === "Z") return 0;
  const match = /^([+-])(0\d|1[0-4]):([0-5]\d)$/.exec(zone);
  if (!match || (match[2] === "14" && match[3] !== "00")) return;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return (match[1] === "-" ? -1 : 1) * minutes * 60;
};

const temporal = (type: string, value: unknown): Temporal | undefined => {
  if (
    typeof value !== "string" ||
    value !== value.trim() ||
    !temporalPatterns.get(type)?.test(value)
  )
    return;
  if (type === "Time") return clock(value);
  const [rawDate = "", rawTime, extra] = value.split("T");
  const date = datePart(rawDate);
  if (!date || extra !== undefined) return;
  if (rawTime === undefined) return { date };
  if (type !== "DateTime" || date.length !== 10) return;
  const zoneLength = rawTime.endsWith("Z") ? 1 : 6;
  const time = clock(rawTime.slice(0, -zoneLength));
  const zone = rawTime.slice(-zoneLength);
  const offset = zoneOffset(zone);
  if (!time || offset === undefined) return;
  return {
    ...time,
    seconds: Date.parse(date + "T00:00:00Z") / 1000 + time.seconds - offset,
  };
};

/** Whether a temporal value is valid for Preview comparisons at its stated precision. */
export const isValidPreviewTemporalValue = (
  type: "Date" | "DateTime" | "Time",
  value: unknown,
): value is string => temporal(type, value) !== undefined;

const temporalOrder = (a: Temporal, b: Temporal): number | undefined => {
  if ("date" in a || "date" in b) {
    if ("date" in a && "date" in b) return precisionOrder(a.date, b.date);
    return undefined;
  }
  const seconds = order(a.seconds, b.seconds);
  if (seconds !== 0) return seconds;
  // A leap second is a zero-width boundary before the regular second.
  if (a.leapSecond !== b.leapSecond) return a.leapSecond ? -1 : 1;
  return precisionOrder(a.fraction, b.fraction);
};

const precisionOrder = (a: string, b: string): number | undefined => {
  if (a === b) return 0;
  // A prefix denotes a wider interval containing the more precise value.
  if (a.startsWith(b) || b.startsWith(a)) return undefined;
  return order(a, b);
};

const optionalStrings = (value: Record<string, unknown>, keys: string[]) =>
  keys.every(
    (key) => value[key] === undefined || typeof value[key] === "string",
  );

/** Whether a value is one its type allows and Preview can read. */
export const validValue = ({ type, value }: PreviewAnswer): boolean => {
  if (type === "Boolean") return typeof value === "boolean";
  if (type === "String") return typeof value === "string";
  if (type === "Integer") return isValidPreviewIntegerValue(value);
  if (type === "Decimal") return finite(value);
  if (temporalPatterns.has(type)) return temporal(type, value) !== undefined;
  if (!isObject(value)) return false;
  if (type === "Coding") return optionalStrings(value, ["system", "code"]);
  if (type === "Reference") return optionalStrings(value, ["reference"]);
  return (
    type === "Quantity" &&
    optionalStrings(value, ["system", "code", "unit", "comparator"]) &&
    (value.value === undefined || finite(value.value))
  );
};

/** The answer a condition compares with. */
export const expectedAnswer = (
  condition: QuestionnaireEnableWhen,
): PreviewAnswer | undefined => {
  const keys = Object.keys(condition).filter((key) => key.startsWith("answer"));
  const key = keys[0];
  if (keys.length !== 1 || !key) return;
  const answer = { type: key.slice(6), value: condition[key] };
  if (!validValue(answer)) return;
  if (condition.operator === "exists")
    return answer.type === "Boolean" ? answer : undefined;
  if (
    !operatorsForAnswerType(answer.type as ValueType).includes(
      condition.operator,
    )
  )
    return;
  if (isObject(answer.value)) {
    if (answer.type === "Coding" && answer.value.code === undefined) return;
    if (answer.type === "Reference" && answer.value.reference === undefined)
      return;
    if (answer.type === "Quantity") {
      // A comparator states a bound, not a value, and a unit code needs its system, so the
      // guide cannot evaluate such a condition.
      const { system } = answer.value;
      if (
        !finite(answer.value.value) ||
        answer.value.comparator !== undefined ||
        (answer.value.code !== undefined &&
          (typeof system !== "string" || system === ""))
      )
        return;
      return answer;
    }
  }
  return answer;
};

/** The types the question's answers can have: its own type, or those of its options. */
export const answerTypesOf = (item: QuestionnaireItem): readonly string[] =>
  item.type === "choice" || item.type === "open-choice" ?
    allowedEnableWhenAnswerTypes(item)
  : [ITEM_TYPE_VALUE_TYPE[item.type] ?? []].flat();

export const matchesQuestion = (
  operator: EnableWhenOperator,
  expected: PreviewAnswer,
  question: QuestionnaireItem,
): boolean => {
  if (!isQuestionType(question.type)) return false;
  if (operator === "exists") return true;
  return allowedEnableWhenAnswerTypes(question).some(
    (type) => type === expected.type,
  );
};

const compareQuantities = (
  operator: EnableWhenOperator,
  answer: Record<string, unknown>,
  expected: Record<string, unknown>,
  text?: string,
  recorded = false,
): Truth => {
  // An answer with a comparator states a bound, so no comparison with it has an outcome.
  if (answer.comparator !== undefined) return undefined;
  const equality = operator === "=" || operator === "!=";
  // The form exports a code without a system as unit text, so only a system without a code
  // leaves its answer partly coded.
  const answerPartlyCoded =
    recorded ?
      !hasCodedQuantityUnit(answer) &&
      (answer.system !== undefined || answer.code !== undefined)
    : hasPartialQuantityUnit(answer) &&
      typeof answer.system === "string" &&
      answer.system !== "";
  if (hasPartialQuantityUnit(expected) || answerPartlyCoded)
    return equality ? false : undefined;
  if (!finite(answer.value) || !finite(expected.value))
    return equality ? false : undefined;
  const sameUnit = quantityUnitsMatch(answer, expected);
  const comparison = exactOrder(answer.value, expected.value, text);
  if (equality) return sameUnit && comparison === 0;
  // Quantities in different or uncoded units have no order.
  if (!sameUnit || !hasCodedQuantityUnit(answer)) return undefined;
  return satisfies(operator, comparison);
};

const satisfies = (
  operator: EnableWhenOperator,
  comparison: number,
): boolean => {
  switch (operator) {
    case ">":
      return comparison > 0;
    case "<":
      return comparison < 0;
    case ">=":
      return comparison >= 0;
    case "<=":
      return comparison <= 0;
    default:
      return comparison === 0;
  }
};

/**
 * Codings are equal when both have a code and their systems and codes are the same, character for
 * character, as the guide compares them.
 */
const compareCodings = (
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Truth =>
  typeof a.code === "string" &&
  a.code !== "" &&
  a.code === b.code &&
  a.system === b.system;

/**
 * An answer and a condition value of different types. In an open-choice question, free text is not
 * equal to a code, and a code is not equal to free text; other pairs have no outcome.
 */
const compareKinds = (
  answer: PreviewAnswer,
  expected: PreviewAnswer,
  answerTypes: readonly string[],
): Truth =>
  answerTypes.includes(answer.type) && answerTypes.includes(expected.type) ?
    false
  : undefined;

const compareFields = (
  operator: EnableWhenOperator,
  type: string,
  answer: Record<string, unknown>,
  expected: Record<string, unknown>,
  text?: string,
  recorded?: boolean,
): Truth => {
  if (type === "Coding") return compareCodings(answer, expected);
  // No question takes Reference answers, so a Reference condition has no outcome.
  if (type === "Reference") return undefined;
  return compareQuantities(operator, answer, expected, text, recorded);
};

const compareAnswer = (
  operator: EnableWhenOperator,
  answer: PreviewAnswer,
  expected: PreviewAnswer,
  answerTypes: readonly string[],
  recorded?: boolean,
): Truth => {
  if (!validValue(answer)) return undefined;
  if (
    numeric(answer.type) &&
    numeric(expected.type) &&
    finite(answer.value) &&
    finite(expected.value)
  )
    return satisfies(
      operator,
      exactOrder(answer.value, expected.value, expected.text),
    );
  const a = temporal(answer.type, answer.value);
  const b = temporal(expected.type, expected.value);
  if (a && b && answer.type === expected.type) {
    // A dateTime without a time names no instant, so it compares with the calendar day the
    // other value states in its own offset.
    const day = (value: unknown, other: Temporal) =>
      answer.type === "DateTime" && "date" in other ?
        temporal("Date", String(value).slice(0, 10))
      : undefined;
    const left = ("date" in a ? undefined : day(answer.value, b)) ?? a;
    const right = ("date" in b ? undefined : day(expected.value, a)) ?? b;
    // Precision that leaves the order open leaves the outcome unknown.
    const comparison = temporalOrder(left, right);
    return comparison === undefined ? undefined : (
        satisfies(operator, comparison)
      );
  }
  if (answer.type !== expected.type)
    return compareKinds(answer, expected, answerTypes);
  if (isObject(answer.value) && isObject(expected.value))
    return compareFields(
      operator,
      expected.type,
      answer.value,
      expected.value,
      expected.text,
      recorded,
    );
  return answer.value === expected.value;
};

export const combine = (values: readonly Truth[], any: boolean): Truth => {
  if (values.includes(any)) return any;
  return values.includes(undefined) ? undefined : !any;
};

/** Whether an entry counts as an answer, also without a value: a Quantity that states only a unit does not. */
export const isAnswer = (answer: PreviewAnswer): boolean =>
  answer.type !== "Quantity" || hasValue(answer);

/** Whether an answer has a value to compare: a Quantity needs a number, as in Grove. */
const hasValue = ({ type, value }: PreviewAnswer): boolean =>
  value !== undefined &&
  (type !== "Quantity" || !isObject(value) || finite(value.value));

/**
 * How a condition's operator holds for a question's answers, as Grove's `satisfy` decides:
 * "!=" holds when no answer equals the value, so also without an answer, and every other
 * operator holds when one answer satisfies it.
 */
export const answerOutcome = (
  operator: EnableWhenOperator,
  expected: PreviewAnswer,
  answers: readonly PreviewAnswer[],
  /** The answer types of the question, from {@link allowedEnableWhenAnswerTypes}. */
  answerTypes: readonly string[] = [],
  /** Whether the answers are those of a stored response, which count as they are. */
  recorded = false,
): Truth => {
  // In the form, a Quantity without a value is no answer, as in Grove.
  const given = recorded ? answers : answers.filter(hasValue);
  if (operator === "exists") return given.length > 0 === expected.value;
  if (given.length === 0) return operator === "!=";
  const outcomes = given.map((answer) =>
    compareAnswer(operator, answer, expected, answerTypes, recorded),
  );
  let result: Truth = false;
  if (outcomes.includes(true)) result = true;
  else if (outcomes.includes(undefined)) result = undefined;
  return operator === "!=" && result !== undefined ? !result : result;
};
