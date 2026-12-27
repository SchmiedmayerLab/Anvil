//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

// Preview starts with exactly the answers Grove's form starts with, so that an author sees what a
// participant gets. Grove reads fewer starting values than the Grove FHIR guide allows; this file
// is the only place that follows Grove instead of the guide.

import type { ItemData } from "../document/model";
import type { Coding } from "../fhir/types";
import {
  choiceKeys,
  getChoice,
  quantityUnitsMatch,
  sameText,
} from "../fhir/values";
import {
  resolveValueSet,
  type ValueSet,
  valueSetCodings,
  type ValueSetExpansionEntry,
} from "../fhir/valueSets";
import { isObject, objectsOf } from "../json";
import type { PreviewAnswer } from "../plugins/types";
import { answerQuantityUnit } from "../standard/units";
import { isValidPreviewTemporalValue } from "./comparison";

/** The questionnaire that holds the items, for the unit value sets it contains. */
export type Container = { contained?: unknown } | undefined;

export interface InitialAnswerEntry {
  answer: PreviewAnswer;
  /** The original `initial` or `answerOption` element. */
  source: object;
}

/** A date and time as the answer records it: whole seconds in the local time zone. */
const localDateTime = (value: unknown): unknown => {
  if (!isValidPreviewTemporalValue("DateTime", value) || !value.includes("T"))
    return value;
  // An instant has no leap second; the answer records the second after it.
  const isLeapSecond = value.includes(":60");
  const date = new Date(value.replace(":60", ":59"));
  if (isLeapSecond) date.setSeconds(date.getSeconds() + 1);
  const offset = -Math.round(date.getTimezoneOffset());
  const local = new Date(date.getTime() + offset * 60_000)
    .toISOString()
    .slice(0, 19);
  if (offset === 0) return `${local}Z`;
  const part = (minutes: number) => String(minutes).padStart(2, "0");
  const size = Math.abs(offset);
  return `${local}${offset < 0 ? "-" : "+"}${part(Math.floor(size / 60))}:${part(size % 60)}`;
};

/** A time answer as Grove records it: nanoseconds at most, and no trailing zeros in the fraction. */
export const recordedTime = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  const [clock = "", fraction = ""] = value.split(".");
  const digits = fraction.slice(0, 9).replace(/(?<!0)0+$/, "");
  return digits ? `${clock}.${digits}` : clock;
};

/** The codes Grove offers from a value set: it reads the first level of an expansion only. */
const offeredCodings = (valueSet: ValueSet): Coding[] =>
  valueSetCodings(
    isObject(valueSet.expansion) ?
      {
        ...valueSet,
        expansion: {
          ...valueSet.expansion,
          contains: objectsOf<ValueSetExpansionEntry>(
            valueSet.expansion.contains,
          ).map((entry) => ({ ...entry, contains: undefined })),
        },
      }
    : valueSet,
  );

/** The Coding of the option it names; one without a system names the only option with its code. */
const optionCoding = (
  item: ItemData,
  value: Record<string, unknown>,
  root: Container,
) => {
  const valueSet = root && resolveValueSet(root, item.answerValueSet);
  const options = [
    ...objectsOf<object>(item.answerOption).map(
      (option) => getChoice(option, "value")?.value,
    ),
    ...(valueSet ? offeredCodings(valueSet) : []),
  ]
    .filter(isObject)
    .filter(
      ({ system, code }) =>
        sameText(code, value.code) &&
        (value.system === undefined || sameText(system, value.system)),
    );
  const [option] = options;
  return option && (value.system !== undefined || options.length === 1) ?
      { ...value, system: option.system, code: option.code }
    : value;
};

/** The answer Grove records for an authored starting value; undefined where it records none. */
const startingAnswer = (
  item: ItemData,
  { type, value }: PreviewAnswer,
  root?: Container,
): PreviewAnswer | undefined => {
  switch (type) {
    case "Quantity":
      // Grove keeps the number and records it in the unit of the question.
      return isObject(value) && typeof value.value === "number" ?
          {
            type,
            value: {
              value: value.value,
              ...answerQuantityUnit(item, undefined, root),
            },
          }
        : undefined;
    case "DateTime":
      return { type, value: localDateTime(value) };
    case "Time":
      return { type, value: recordedTime(value) };
    case "Coding":
      return isObject(value) && typeof value.code === "string" ?
          { type, value: optionCoding(item, value, root) }
        : undefined;
    default:
      return { type, value };
  }
};

/**
 * The answers Grove starts an item with and their authored elements, in document order: for a
 * choice its initially selected options or else its initial Codings, otherwise the first `initial`.
 */
export const initialAnswerEntries = (
  item: ItemData,
  root?: Container,
): InitialAnswerEntry[] => {
  const read = (source: object): InitialAnswerEntry[] => {
    const value = getChoice(source, "value");
    const answer =
      value &&
      startingAnswer(item, { type: value.type, value: value.value }, root);
    return answer ? [{ answer, source }] : [];
  };
  const initial = objectsOf<object>(item.initial);
  if (item.type !== "choice" && item.type !== "open-choice")
    return initial.slice(0, 1).flatMap(read);
  const selected = objectsOf<{ initialSelected?: unknown }>(item.answerOption)
    .filter((option) => option.initialSelected === true)
    .flatMap(read);
  return selected.length > 0 ?
      selected
    : initial.flatMap(read).filter(({ answer }) => answer.type === "Coding");
};

/** The part of an authored starting value that Grove leaves out; undefined where it reads all of it. */
const omission = (
  stated: unknown,
  { type, value }: PreviewAnswer,
): string | undefined => {
  if (type === "Quantity" && isObject(stated) && isObject(value)) {
    const hasUnit = [stated.unit, stated.system, stated.code].some(
      (part) => part !== undefined,
    );
    return hasUnit && !quantityUnitsMatch(stated, value) ? "unit" : undefined;
  }
  return (
      type === "DateTime" && typeof stated === "string" && /\.\d/.test(stated)
    ) ?
      "fraction of a second"
    : undefined;
};

/** The authored starting values that Grove does not use as stated, by their path in the item. */
export const omittedStartingValues = (
  item: ItemData,
  root?: Container,
): Array<{ path: string; message: string }> => {
  const used = new Map(
    initialAnswerEntries(item, root).map(({ source, answer }) => [
      source,
      answer,
    ]),
  );
  const find = (name: "initial" | "answerOption") =>
    (Array.isArray(item[name]) ? (item[name] as unknown[]) : []).flatMap(
      (source, index) => {
        if (
          !isObject(source) ||
          choiceKeys(source, "value").length === 0 ||
          (name === "answerOption" && source.initialSelected !== true)
        )
          return [];
        const answer = used.get(source);
        const part =
          answer && omission(getChoice(source, "value")?.value, answer);
        if (answer && !part) return [];
        const message =
          part ?
            `Grove starts without the ${part} of this starting value, and so does Preview.`
          : "Grove does not use this starting value, and neither does Preview.";
        return [{ path: `${name}[${index}]`, message }];
      },
    );
  return [...find("initial"), ...find("answerOption")];
};
