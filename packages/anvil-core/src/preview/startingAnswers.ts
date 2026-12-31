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

/** Seconds since 1970 of the date Foundation counts from. */
const FOUNDATION_EPOCH = Date.UTC(2001, 0, 1) / 1000;

/** A date and time as the answer records it: whole seconds in the local time zone. */
const localDateTime = (stated: unknown): unknown => {
  // Grove also reads a leap second with a zero fraction.
  const value =
    typeof stated === "string" ?
      stated.replace(/:60\.0+(?=\D)/, ":60")
    : stated;
  if (!isValidPreviewTemporalValue("DateTime", value)) return stated;
  const parts = /^(.{10}T\d\d:\d\d):([\d.]+)([Z+-].*)$/.exec(value);
  if (!parts) return stated;
  const [, minute = "", seconds, zone = ""] = parts;
  // Grove adds the seconds to an instant, a number of seconds since 2001. A leap second becomes
  // the next second, and so does a fraction too close to it for this number.
  const start = Date.parse(minute + zone) / 1000 - FOUNDATION_EPOCH;
  const instant = Math.floor(start + Number(seconds)) + FOUNDATION_EPOCH;
  const date = new Date(instant * 1000);
  const offset = -Math.round(date.getTimezoneOffset());
  const local = new Date(date.getTime() + offset * 60_000);
  // FHIR writes years with four digits; beyond them, the stated value names the same instant.
  if (local.getUTCFullYear() < 1 || local.getUTCFullYear() > 9999)
    return stated;
  const text = local.toISOString().slice(0, 19);
  if (offset === 0) return `${text}Z`;
  const part = (minutes: number) => String(minutes).padStart(2, "0");
  const size = Math.abs(offset);
  return `${text}${offset < 0 ? "-" : "+"}${part(Math.floor(size / 60))}:${part(size % 60)}`;
};

/** A time answer as Grove records it: nanoseconds at most, and no trailing zeros in the fraction. */
export const recordedTime = (value: unknown): unknown => {
  if (typeof value !== "string" || !/^[\d:]+(?:\.\d+)?$/.test(value))
    return value;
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

type CodingReader = (value: Record<string, unknown>) => Record<string, unknown>;

const codeKey = (code: unknown): unknown =>
  typeof code === "string" ? code.normalize() : code;

/**
 * Reads the Coding of the option that an `initial` names; one without a system names the only
 * option with its code. The options are indexed once, when the first Coding is read.
 */
const optionReader = (item: ItemData, root: Container): CodingReader => {
  let index: Map<unknown, Array<Record<string, unknown>>> | undefined;
  const optionsByCode = () => {
    if (index) return index;
    index = new Map();
    const valueSet = root && resolveValueSet(root, item.answerValueSet);
    for (const option of [
      ...objectsOf<object>(item.answerOption).map(
        (entry) => getChoice(entry, "value")?.value,
      ),
      ...(valueSet ? offeredCodings(valueSet) : []),
    ]) {
      if (!isObject(option)) continue;
      const key = codeKey(option.code);
      const known = index.get(key);
      if (known) known.push(option);
      else index.set(key, [option]);
    }
    return index;
  };
  return (value) => {
    const named = optionsByCode().get(codeKey(value.code)) ?? [];
    const options =
      value.system === undefined ?
        named
      : named.filter(({ system }) => sameText(system, value.system));
    const [option] = options;
    return option && (value.system !== undefined || options.length === 1) ?
        { ...value, system: option.system, code: option.code }
      : value;
  };
};

/** The answer Grove records for an authored starting value; undefined where it records none. */
const startingAnswer = (
  item: ItemData,
  { type, value }: PreviewAnswer,
  root: Container,
  readCoding: CodingReader,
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
      // An option keeps its spelling, which tells it apart from the other options.
      return {
        type,
        value: item.type === "time" ? recordedTime(value) : value,
      };
    case "Coding":
      return isObject(value) && typeof value.code === "string" ?
          { type, value: readCoding(value) }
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
  const read = (
    source: object,
    readCoding: CodingReader,
  ): InitialAnswerEntry[] => {
    const value = getChoice(source, "value");
    const answer =
      value &&
      startingAnswer(
        item,
        { type: value.type, value: value.value },
        root,
        readCoding,
      );
    return answer ? [{ answer, source }] : [];
  };
  // An option that starts selected is its own Coding.
  const readOption = (source: object) => read(source, (value) => value);
  const initial = objectsOf<object>(item.initial);
  if (item.type !== "choice" && item.type !== "open-choice")
    return initial.slice(0, 1).flatMap(readOption);
  const selected = objectsOf<{ initialSelected?: unknown }>(item.answerOption)
    .filter((option) => option.initialSelected === true)
    .flatMap(readOption);
  if (selected.length > 0) return selected;
  const readInitial = optionReader(item, root);
  // Two Codings can name the same option, which starts selected once.
  const named = new Set<string>();
  return initial
    .flatMap((source) => read(source, readInitial))
    .filter(({ answer: { type, value } }) => {
      if (type !== "Coding" || !isObject(value)) return false;
      const key = JSON.stringify([codeKey(value.system), codeKey(value.code)]);
      if (named.has(key)) return false;
      named.add(key);
      return true;
    });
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
    const parts = [
      ...(stated.comparator === undefined ? [] : ["the comparator"]),
      ...(hasUnit && !quantityUnitsMatch(stated, value) ? ["the unit"] : []),
    ];
    return parts.length > 0 ? parts.join(" and ") : undefined;
  }
  if (type === "Time" && stated !== recordedTime(value))
    return "part of the fraction of a second";
  return (
      type === "DateTime" && typeof stated === "string" && /\.\d/.test(stated)
    ) ?
      "the fraction of a second"
    : undefined;
};

/** Whether Grove refuses to open a questionnaire with this starting value. */
const isRefused = (
  item: ItemData,
  stated: unknown,
  { type, value }: PreviewAnswer,
  root: Container,
): boolean => {
  if (type === "Attachment" || type === "Reference") return true;
  // The Coding of a named option is a copy, so the authored one names none of the options.
  if (type !== "Coding" || value !== stated) return false;
  const valueSet = root && resolveValueSet(root, item.answerValueSet);
  return (
    objectsOf(item.answerOption).length > 0 ||
    // Grove takes the options from the first level of an expansion, so a Coding beneath it names none.
    objectsOf(valueSet?.expansion?.contains).length > 0 ||
    (valueSet !== undefined && offeredCodings(valueSet).length > 0)
  );
};

/** The authored starting values that Grove does not use as stated, by their path in the item. */
export const omittedStartingValues = (
  item: ItemData,
  root?: Container,
): Array<{ path: string; message: string; refused?: true }> => {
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
        const stated = getChoice(source, "value")?.value;
        if (
          name === "initial" &&
          answer &&
          isRefused(item, stated, answer, root)
        )
          return [
            {
              path: `${name}[${index}]`,
              message:
                "Grove cannot open a questionnaire with this starting value.",
              refused: true,
            },
          ];
        const part = answer && omission(stated, answer);
        if (answer && !part) return [];
        const message =
          part ?
            `Grove starts without ${part} of this starting value, and so does Preview.`
          : "Grove does not use this starting value, and neither does Preview.";
        return [{ path: `${name}[${index}]`, message }];
      },
    );
  return [...find("initial"), ...find("answerOption")];
};
