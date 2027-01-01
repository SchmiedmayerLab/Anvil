//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  ANSWER_OPTION_VALUE_TYPES,
  choiceKeys,
  type EditorDocument,
  formatValue,
  getChoice,
  isObject,
  type ItemData,
  objectsOf,
  type QuestionnaireAnswerOption,
  resolveValueSet,
  UCUM_SYSTEM,
  type ValueSet,
  valueSetCodings,
  type ValueType,
} from "@schmiedmayerlab/anvil-core";
import { Fragment } from "react";
import {
  previewLocale,
  type ReaderLanguage,
  readerText,
  type ReaderText,
} from "../preview/language";

export interface Option extends ReaderText {
  text: string;
  /** The FHIR type of the value; undefined when it cannot be read. */
  type?: string;
  /** The code of a Coding. */
  code?: string;
  /** What tells options with the same text and code apart: a system, a reference or the source text. */
  identity?: string;
  /** The language of `identity`, when that is a text. */
  identityLang?: string;
  preselected?: boolean;
  /** An option that deselects the others of a question with several answers. */
  exclusive?: boolean;
  /** A starting answer that is not among the options. */
  unlisted?: boolean;
  /** A Coding without a code. */
  codeMissing?: boolean;
}

export const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** The first of the texts; a fallback such as a code belongs to no language. */
const named = (display: ReaderText, ...others: unknown[]) => {
  if (display.text !== undefined) return { ...display, text: display.text };
  const text = others.map(textOf).find((other) => other !== undefined);
  return text === undefined ? undefined : (
      { text, lang: undefined, translated: true }
    );
};

export const NO_DISPLAY: ReaderText = {
  text: undefined,
  lang: undefined,
  translated: true,
};

const readCoding = (
  { system, code, display, _display }: Record<string, unknown>,
  reader: ReaderLanguage,
) => {
  if ([system, code].some((part) => part !== undefined && !textOf(part)))
    return undefined;
  // UCUM displays are the same in every language.
  const text = named(
    system === UCUM_SYSTEM ?
      {
        ...readerText(display, undefined, reader),
        lang: undefined,
        translated: true,
      }
    : readerText(display, _display, reader),
    code,
  );
  return (
    text && {
      ...text,
      type: "Coding",
      // As Preview compares them, character for character.
      code: literalOf(code),
      identity: literalOf(system),
      codeMissing: code === undefined,
    }
  );
};

/**
 * A string as it tells answers apart: quoted where white space that a page does not show
 * distinguishes it, such as a trailing space.
 */
export const literalOf = (value: unknown): string | undefined => {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return value.replaceAll(/\s+/g, " ").trim() === value ?
      value
    : JSON.stringify(value);
};

/** Whether a primitive value has the JSON type of its FHIR type. */
const isPrimitive = (type: string, value: unknown): boolean => {
  switch (type) {
    case "Boolean":
      return typeof value === "boolean";
    case "Integer":
      return Number.isInteger(value);
    case "Decimal":
      return typeof value === "number" && Number.isFinite(value);
    default:
      return typeof value === "string";
  }
};

/** The value of an answer option or a starting answer as text; undefined when it cannot be read. */
export const readOption = (
  option: QuestionnaireAnswerOption,
  reader: ReaderLanguage,
  /** The value types the element allows. */
  types: readonly ValueType[] = ANSWER_OPTION_VALUE_TYPES,
) => {
  const choice = getChoice(option, "value");
  if (
    !choice ||
    choiceKeys(option, "value").length > 1 ||
    !types.includes(choice.type as ValueType)
  )
    return undefined;
  const { type, value } = choice;
  if (type === "String") {
    const text = named(readerText(value, option._valueString, reader));
    return (
      text && {
        ...text,
        type,
        identity: literalOf(value),
        identityLang: reader.source?.baseName,
      }
    );
  }
  if (!isObject(value)) {
    const text =
      isPrimitive(type, value) ?
        named(NO_DISPLAY, formatValue(type, value))
      : undefined;
    return text && { ...text, type };
  }
  if (type === "Coding") return readCoding(value, reader);
  if (type !== "Reference") return undefined;
  const { reference, identifier, display, _display } = value;
  const { system, value: number } = isObject(identifier) ? identifier : {};
  const target = textOf(reference) ?? textOf(number);
  const text = named(readerText(display, _display, reader), target);
  const identity = textOf(reference) ?? listOf(textOf(system)).concat(target);
  return text && { ...text, type, identity: [identity].flat().join(" ") };
};

export const listOf = (value: unknown): unknown[] =>
  value === undefined ? [] : [value].flat();

/**
 * A contained value set can state a language of its own. Its texts are then read in the
 * language of the questionnaire, unless the reader asks for another.
 */
const readerOf = (
  valueSet: ValueSet | undefined,
  reader: ReaderLanguage,
): ReaderLanguage => {
  const own = previewLocale(valueSet?.language);
  return own ?
      { language: reader.language ?? reader.source, source: own }
    : reader;
};

export interface Detail {
  text: string;
  lang?: string;
  /** A literal whose white space matters and is shown as written. */
  literal?: boolean;
}

/** What is shown after the text of each option: its code, and what else tells it apart from the others. */
export const distinguished = (options: readonly Option[]): Detail[][] => {
  const steps: Array<(option: Option) => Detail | undefined> = [
    ({ text, code }) =>
      code === undefined || code === text ? undefined : { text: code },
    ({ text, type, identity, identityLang }) =>
      identity === undefined || identity === text ?
        undefined
      : { text: identity, lang: identityLang, literal: type === "String" },
    ({ type }) => (type === undefined ? undefined : { text: type }),
  ];
  const details = options.map((): Detail[] => []);
  const labels = () =>
    options.map(({ text }, index) =>
      // As a page shows them, where white space has no length.
      optionLabelText(text, details[index] ?? []).replaceAll(/\s+/g, " "),
    );
  steps.forEach((step, level) => {
    const shown = labels();
    const uses = new Map<string, Set<string>>();
    options.forEach(({ type, code, identity }, index) => {
      const label = shown[index] ?? "";
      const answers = uses.get(label) ?? new Set();
      uses.set(label, answers.add(JSON.stringify([type, code, identity])));
    });
    options.forEach((option, index) => {
      const detail = step(option);
      // The code is always shown, anything else only where different answers would look the same.
      if (
        detail &&
        (level === 0 || (uses.get(shown[index] ?? "")?.size ?? 0) > 1)
      )
        details[index]?.push(detail);
    });
  });
  return details;
};

/**
 * The answer options of a question and the reader of their texts: its own options, or else the
 * codes of the value set it names.
 */
export const optionSource = (
  item: ItemData,
  document: EditorDocument,
  reader: ReaderLanguage,
): {
  own: QuestionnaireAnswerOption[];
  valueSet: ValueSet | undefined;
  entries: QuestionnaireAnswerOption[];
  reader: ReaderLanguage;
} => {
  const own = objectsOf<QuestionnaireAnswerOption>(item.answerOption);
  if (own.length > 0) return { own, valueSet: undefined, entries: own, reader };
  const valueSet = resolveValueSet(document.root, item.answerValueSet);
  return {
    own,
    valueSet,
    entries: (valueSet ? valueSetCodings(valueSet) : []).map((valueCoding) => ({
      valueCoding,
    })),
    reader: readerOf(valueSet, reader),
  };
};

/** The text of an option followed by its details in parentheses, each in its own language. */
export const OptionLabel = ({
  text,
  details,
}: {
  text: ReaderText & { text: string };
  details: readonly Detail[];
}) => (
  <>
    <span lang={text.lang} dir="auto">
      {text.text}
    </span>
    {details.map(({ text: detail, lang, literal }, at) => (
      // The details only change together with the questionnaire.
      // eslint-disable-next-line @eslint-react/no-array-index-key
      <Fragment key={at}>
        {at === 0 ? " (" : ", "}
        <span lang={lang} className={literal ? "anvil-literal" : undefined}>
          {detail}
        </span>
      </Fragment>
    ))}
    {details.length > 0 && ")"}
  </>
);

/** An option's text and details as plain text, for labels. */
export const optionLabelText = (text: string, details: readonly Detail[]) =>
  details.length > 0 ?
    `${text} (${details.map((detail) => detail.text).join(", ")})`
  : text;
