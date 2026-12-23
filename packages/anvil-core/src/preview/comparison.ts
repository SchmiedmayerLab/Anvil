//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { ItemData } from "../document/model";
import {
  allowedEnableWhenAnswerTypes,
  isItemType,
  isQuestionType,
  operatorsForAnswerType,
} from "../fhir/constants";
import type {
  EnableWhenOperator,
  QuestionnaireEnableWhen,
  ValueType,
} from "../fhir/types";
import {
  FHIR_PATTERNS,
  hasCodedQuantityUnit,
  quantityUnitsMatch,
} from "../fhir/values";
import { isObject } from "../json";
import type { PreviewAnswer } from "../plugins/types";
import { conditionQuantity } from "../standard/units";

type Truth = boolean | undefined;

/**
 * The outcome of a comparison: a definite `value`, or `undefined` where Grove's outcome is
 * unknown too. `open` marks an unknown outcome that Grove may decide where Preview cannot.
 */
export interface Outcome {
  value: Truth;
  open: boolean;
}

const definite = (value: boolean): Outcome => ({ value, open: false });
const UNKNOWN: Outcome = { value: undefined, open: false };
const OPEN: Outcome = { value: undefined, open: true };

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

const withoutTrailingZeros = (digits: string): string => {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === "0") end -= 1;
  return digits.slice(0, end);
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
    // Grove keeps the digits of a second's fraction without trailing zeros.
    fraction: withoutTrailingZeros(fraction),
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

const validValue = ({ type, value }: PreviewAnswer): boolean => {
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

/**
 * The answer a condition compares with. With the source question, a Quantity unit code without
 * a system takes the system that question gives it, as in Grove.
 */
export const expectedAnswer = (
  condition: QuestionnaireEnableWhen,
  source?: { item: ItemData; root?: { contained?: unknown } },
): PreviewAnswer | undefined => {
  const keys = Object.keys(condition).filter((key) => key.startsWith("answer"));
  const key = keys[0];
  if (keys.length !== 1 || !key) return;
  let answer = { type: key.slice(6), value: condition[key] };
  if (!validValue(answer)) return;
  if (answer.type === "Quantity" && source && isObject(answer.value))
    answer = {
      ...answer,
      value: conditionQuantity(answer.value, source.item, source.root),
    };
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
      if (!finite(answer.value.value)) return;
      // Grove ignores a comparator on the condition's Quantity. An ordered bound without a
      // coded unit compares with no answer, but still decides while the question has none.
      const value = { ...answer.value };
      delete value.comparator;
      return { type: answer.type, value };
    }
  }
  return answer;
};

export const matchesQuestion = (
  operator: EnableWhenOperator,
  expected: PreviewAnswer,
  type: string,
): boolean => {
  if (!isItemType(type) || !isQuestionType(type)) return false;
  if (operator === "exists") return true;
  return allowedEnableWhenAnswerTypes(type).includes(
    expected.type as ValueType,
  );
};

const compareQuantities = (
  operator: EnableWhenOperator,
  answer: Record<string, unknown>,
  expected: Record<string, unknown>,
): Outcome => {
  if (answer.comparator !== undefined) return OPEN;
  const equality = operator === "=" || operator === "!=";
  if (!finite(answer.value) || !finite(expected.value))
    return equality ? definite(false) : OPEN;
  const sameUnit = quantityUnitsMatch(answer, expected);
  if (equality) return definite(sameUnit && answer.value === expected.value);
  // Grove leaves the order of quantities in different or uncoded units unknown.
  if (!sameUnit || !hasCodedQuantityUnit(answer)) return UNKNOWN;
  return definite(satisfies(operator, order(answer.value, expected.value)));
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

/** A Coding's system, where an empty one counts as none, as Grove reads it. */
const codingSystem = (coding: Record<string, unknown>) =>
  typeof coding.system === "string" && coding.system !== "" ?
    coding.system
  : undefined;

/** Grove's option token of a Coding: `system|code`, or the code without a system. */
const codingToken = (coding: Record<string, unknown>) => {
  const system = codingSystem(coding);
  return system === undefined ?
      coding.code
    : `${system}|${String(coding.code)}`;
};

/**
 * Whether Preview can tell the token Grove reads for a Coding: Grove may rewrite a system with
 * brackets, percent signs, or characters a URL does not allow, and a `|` in a system or code can make tokens collide.
 */
const plainCoding = (coding: Record<string, unknown>) => {
  const system = codingSystem(coding);
  return (
    typeof coding.code === "string" &&
    !coding.code.includes("|") &&
    (system === undefined || /^[\w\-.~:/?#@!$&'()*+,;=]+$/.test(system))
  );
};

/**
 * Grove matches a Coding by its option token, as Swift compares strings: canonically equivalent
 * Unicode text is equal.
 */
const compareCodings = (
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Outcome =>
  plainCoding(a) && plainCoding(b) ?
    definite(
      String(codingToken(a)).normalize() === String(codingToken(b)).normalize(),
    )
  : OPEN;

/** Grove's option token prefixes for string, integer, date, and time options. */
const OPTION_KINDS = ["string|", "integer|", "date|", "time|"];

/** An answer and a condition value of different types, which Grove does not equal or order. */
const compareKinds = (
  answer: PreviewAnswer,
  expected: PreviewAnswer,
): Outcome => {
  // Grove orders a time option against a date condition, which Preview does not.
  if (temporalPatterns.has(answer.type) && temporalPatterns.has(expected.type))
    return OPEN;
  // Grove matches the token of a string, integer, date, or time option, such as
  // `string|Yes`, against a Coding with that token.
  if (expected.type === "Coding" && isObject(expected.value)) {
    const token = String(codingToken(expected.value));
    if (OPTION_KINDS.some((kind) => token.startsWith(kind))) return OPEN;
  }
  return definite(false);
};

const compareFields = (
  operator: EnableWhenOperator,
  type: string,
  answer: Record<string, unknown>,
  expected: Record<string, unknown>,
): Outcome => {
  if (type === "Coding") return compareCodings(answer, expected);
  // Grove does not convert a Reference condition, so Preview cannot tell its outcome.
  if (type === "Reference") return OPEN;
  return compareQuantities(operator, answer, expected);
};

const compareAnswer = (
  operator: EnableWhenOperator,
  answer: PreviewAnswer,
  expected: PreviewAnswer,
): Outcome => {
  if (!validValue(answer)) return OPEN;
  if (
    numeric(answer.type) &&
    numeric(expected.type) &&
    finite(answer.value) &&
    finite(expected.value)
  )
    return definite(satisfies(operator, order(answer.value, expected.value)));
  const a = temporal(answer.type, answer.value);
  const b = temporal(expected.type, expected.value);
  if (a && b && answer.type === expected.type) {
    // As in Grove, a dateTime condition without a time compares with the answer's date.
    const left =
      answer.type === "DateTime" && "date" in b && !("date" in a) ?
        temporal("Date", String(answer.value).slice(0, 10))
      : a;
    // An answer without a time against a condition with one: Grove reads it as midnight
    // in the participant's time zone, which Preview does not know.
    if (!left || "date" in left !== "date" in b) return OPEN;
    // Grove rolls a leap second over and keeps nanoseconds, which Preview does not model.
    if (
      [left, b].some(
        (t) => "seconds" in t && (t.leapSecond || t.fraction.length > 9),
      )
    )
      return OPEN;
    // Precision that leaves the order open leaves Grove's outcome unknown too.
    const comparison = temporalOrder(left, b);
    return comparison === undefined ? UNKNOWN : (
        definite(satisfies(operator, comparison))
      );
  }
  if (answer.type !== expected.type) return compareKinds(answer, expected);
  if (isObject(answer.value) && isObject(expected.value))
    return compareFields(operator, expected.type, answer.value, expected.value);
  return definite(answer.value === expected.value);
};

export const combine = (values: readonly Truth[], any: boolean): Truth => {
  if (values.includes(any)) return any;
  return values.includes(undefined) ? undefined : !any;
};

/** Whether an answer counts as a response: a Quantity needs a value, as in Grove. */
export const hasValue = (answer: PreviewAnswer): boolean =>
  answer.type !== "Quantity" ||
  !isObject(answer.value) ||
  finite(answer.value.value);

/**
 * How a condition's operator holds for a question's answers, as Grove's `satisfy` decides:
 * "!=" holds when no answer equals the value, so also without an answer, and every other
 * operator holds when one answer satisfies it.
 */
export const answerOutcome = (
  operator: EnableWhenOperator,
  expected: PreviewAnswer,
  answers: readonly PreviewAnswer[],
): Outcome => {
  // A Quantity answer without a value is no answer, as in Grove.
  const given = answers.filter(hasValue);
  if (operator === "exists")
    return definite(given.length > 0 === expected.value);
  if (given.length === 0) return definite(operator === "!=");
  const outcomes = given.map((answer) =>
    compareAnswer(operator, answer, expected),
  );
  let result = definite(false);
  if (outcomes.some(({ value }) => value === true)) result = definite(true);
  else if (outcomes.some(({ open }) => open)) result = OPEN;
  else if (outcomes.some(({ value }) => value === undefined)) result = UNKNOWN;
  return operator === "!=" && result.value !== undefined ?
      definite(!result.value)
    : result;
};

/** {@link answerOutcome}, with outcomes Preview cannot tell reported as unknown. */
export const compareAnswers = (
  operator: EnableWhenOperator,
  expected: PreviewAnswer,
  answers: readonly PreviewAnswer[],
): Truth => answerOutcome(operator, expected, answers).value;
