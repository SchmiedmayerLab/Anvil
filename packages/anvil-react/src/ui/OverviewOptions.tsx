//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  choiceKeys,
  type Coding,
  type EditorDocument,
  expansionEntries,
  formatValue,
  getChoice,
  initialAnswerEntries,
  isObject,
  type ItemData,
  objectsOf,
  type QuestionnaireAnswerOption,
  resolveValueSet,
  UCUM_SYSTEM,
  type ValueSet,
  valueSetCodings,
  type ValueSetExpansionEntry,
  type ValueSetInclude,
} from "@schmiedmayerlab/anvil-core";
import {
  previewLocale,
  type ReaderLanguage,
  readerText,
  type ReaderText,
} from "../preview/language";
import { untranslatedNote } from "./FlowRows";
import { type UiText } from "./locale";

/** How many options of one question are listed, besides the preselected ones. */
const LISTED = 30;

interface Option extends ReaderText {
  text: string;
  /** The code of a Coding. */
  code?: string;
  /** What tells options with the same text and code apart: a system or a reference. */
  identity?: string;
  preselected?: boolean;
  /** A starting answer that is not among the options. */
  unlisted?: boolean;
}

/** The types whose control in Preview never shows options. */
const OTHER_CONTROLS = new Set<unknown>([
  "display",
  "group",
  "boolean",
  "quantity",
]);

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** The first of the texts; a fallback such as a code belongs to no language. */
const named = (display: ReaderText, ...others: unknown[]) => {
  if (display.text !== undefined) return { ...display, text: display.text };
  const text = others.map(textOf).find((other) => other !== undefined);
  return text === undefined ? undefined : (
      { text, lang: undefined, translated: true }
    );
};

const NO_DISPLAY: ReaderText = {
  text: undefined,
  lang: undefined,
  translated: true,
};

const readCoding = (
  { system, code, display, _display }: Record<string, unknown>,
  reader: ReaderLanguage,
) => {
  // UCUM displays are the same in every language.
  const metadata = system === UCUM_SYSTEM ? undefined : _display;
  if ([system, code].some((part) => part !== undefined && !textOf(part)))
    return undefined;
  const text = named(readerText(display, metadata, reader), code);
  return text && { ...text, code: textOf(code), identity: textOf(system) };
};

/** The value of an answer option as text; undefined when it cannot be read. */
const readOption = (
  option: QuestionnaireAnswerOption,
  reader: ReaderLanguage,
) => {
  const choice = getChoice(option, "value");
  if (!choice || choiceKeys(option, "value").length > 1) return undefined;
  const { type, value } = choice;
  if (type === "String") {
    const text = named(readerText(value, option._valueString, reader));
    return text && { ...text, identity: textOf(value) };
  }
  if (!isObject(value)) {
    const expected =
      type === "Integer" || type === "Decimal" ? "number" : "string";
    return typeof value === expected ?
        named(NO_DISPLAY, formatValue(type, value))
      : undefined;
  }
  if (type === "Coding") return readCoding(value, reader);
  if (type !== "Reference") return undefined;
  const { reference, identifier, display, _display } = value;
  const { system, value: number } = isObject(identifier) ? identifier : {};
  const target = textOf(reference) ?? textOf(number);
  const text = named(readerText(display, _display, reader), target);
  const identity = textOf(reference) ?? listOf(textOf(system)).concat(target);
  return text && { ...text, identity: [identity].flat().join(" ") };
};

const listOf = (value: unknown): unknown[] =>
  value === undefined ? [] : [value].flat();

const count = (value: unknown): number =>
  typeof value === "number" && value > 0 ? value : 0;

/** How many codes a value set states, and whether rules beyond the stated codes decide its options. */
const extentOf = (valueSet: ValueSet) => {
  const { compose, expansion } = valueSet;
  if (objectsOf(expansion?.contains).length > 0) {
    const entries = expansionEntries(valueSet);
    const offset = count(expansion?.offset);
    return {
      stated: entries.length,
      total: Math.max(offset + entries.length, count(expansion?.total)),
      hasRules:
        offset > 0 ||
        objectsOf<{ name?: unknown }>(expansion?.parameter).some(
          ({ name }) => name === "filter",
        ) ||
        objectsOf<ValueSetExpansionEntry>(entries).some(
          ({ abstract, inactive }) => abstract === true || inactive === true,
        ),
    };
  }
  const includes = listOf(compose?.include);
  const stated = includes.flatMap((include) =>
    isObject(include) ? listOf(include.concept) : [include],
  ).length;
  return {
    stated,
    total: stated,
    hasRules:
      listOf(compose?.exclude).length > 0 ||
      objectsOf<ValueSetInclude>(includes).some(
        ({ concept, filter, valueSet }) =>
          listOf(concept).length === 0 ||
          listOf(filter).length > 0 ||
          listOf(valueSet).length > 0,
      ),
  };
};

const sameCoding = (left: Coding, right: unknown): boolean =>
  isObject(right) && left.code === right.code && left.system === right.system;

const isChoice = ({ type }: ItemData): boolean =>
  type === "choice" || type === "open-choice";

/** A contained value set can state a language of its own. */
const readerOf = (
  valueSet: ValueSet | undefined,
  reader: ReaderLanguage,
): ReaderLanguage => ({
  ...reader,
  source: previewLocale(valueSet?.language) ?? reader.source,
});

interface Offer {
  options: Option[];
  total: number;
  notes: string[];
}

interface Context {
  item: ItemData;
  document: EditorDocument;
  reader: ReaderLanguage;
  t: UiText;
  locale: string;
}

/** The answers a choice question starts with, as far as they name an option. */
const startingAnswers = ({ item, document, reader }: Context) => {
  const entries =
    isChoice(item) ? initialAnswerEntries(item, document.root) : [];
  const codings = entries.flatMap(({ answer }) =>
    isObject<Coding>(answer.value) ? [answer.value] : [],
  );
  return {
    includes: (coding: unknown, option?: object) =>
      entries.some(({ source }) => source === option) ||
      codings.some((other) => sameCoding(other, coding)),
    /** The starting answers that are none of the options. */
    besides: (options: readonly unknown[]): Option[] =>
      codings
        .filter((coding) => !options.some((other) => sameCoding(coding, other)))
        .flatMap((coding) => {
          const text = readCoding({ ...coding }, reader);
          return text ? [{ ...text, preselected: true }] : [];
        }),
  };
};

const ownOffer = (
  own: readonly QuestionnaireAnswerOption[],
  context: Context,
): Offer => {
  const { item, reader, t } = context;
  const starting = startingAnswers(context);
  const options = own.map((option, index): Option => ({
    ...(readOption(option, reader) ?? {
      ...NO_DISPLAY,
      text: t("optionUnreadable", { number: index + 1 }),
    }),
    preselected: starting.includes(option.valueCoding, option),
  }));
  const others = starting.besides(own.map(({ valueCoding }) => valueCoding));
  return {
    options: [...options, ...others.map((o) => ({ ...o, unlisted: true }))],
    total: own.length,
    notes: item.answerValueSet === undefined ? [] : [t("optionsTwice")],
  };
};

const valueSetOffer = (
  valueSet: ValueSet | undefined,
  title: ReaderText,
  context: Context,
): Offer => {
  const { item, t, locale, reader } = context;
  const starting = startingAnswers(context);
  const codings = valueSet ? valueSetCodings(valueSet) : [];
  const own = readerOf(valueSet, reader);
  const options = codings.flatMap((coding): Option[] => {
    const text = readCoding({ ...coding }, own);
    return text ? [{ ...text, preselected: starting.includes(coding) }] : [];
  });
  const { stated, total, hasRules } =
    valueSet ? extentOf(valueSet) : { stated: 0, total: 0, hasRules: false };
  const notes: string[] = [];
  if (textOf(item.answerValueSet) === undefined)
    notes.push(t("valueSetUnreadable"));
  else if (stated === 0) notes.push(t("valueSetUnlisted"));
  else {
    if (stated > options.length)
      notes.push(t("codesUnreadable", { count: stated - options.length }));
    if (hasRules) notes.push(t("valueSetRules"));
  }
  // The row of the question counts its own texts, but not those of a value set.
  const untranslated = [title, ...options].filter(
    ({ translated }) => !translated,
  ).length;
  if (untranslated > 0)
    notes.push(`${untranslatedNote(untranslated, reader, t, locale)}.`);
  const others = starting.besides(codings);
  return {
    options: [
      ...options,
      ...others.map((other) => ({ ...other, unlisted: stated > 0 })),
    ],
    total,
    notes,
  };
};

/** The answer options of a question, or the value set they come from with the codes it lists. */
export const OverviewOptions = (props: Context) => {
  const { item, document, reader, t } = props;
  const own = objectsOf<QuestionnaireAnswerOption>(item.answerOption);
  const isUsed =
    isChoice(item) ||
    // Of the other types, only these can be answered with one of the options.
    (own.length > 0 && !OTHER_CONTROLS.has(item.type));
  if (own.length === 0 && item.answerValueSet === undefined && !isUsed)
    return null;
  if (!isUsed || (own.length === 0 && item.answerValueSet === undefined))
    return (
      <div className="anvil-overview-options">
        <p>{t(isUsed ? "noOptions" : "optionsUnused")}</p>
      </div>
    );

  const reference = textOf(item.answerValueSet);
  const valueSet = resolveValueSet(document.root, reference);
  const title = readerText(
    valueSet?.title ?? valueSet?.name,
    valueSet?.title === undefined ? valueSet?._name : valueSet._title,
    readerOf(valueSet, reader),
  );
  const { options, total, notes } =
    own.length > 0 ?
      ownOffer(own, props)
    : valueSetOffer(valueSet, title, props);
  const listed = options.filter(
    ({ preselected }, index) => index < LISTED || preselected,
  );
  const known = listed.filter(({ unlisted }) => !unlisted).length;
  if (known > 0 && known < total)
    notes.push(t("optionsListed", { listed: known, count: total }));

  const shared = new Map<string, number>();
  const labelOf = ({ text, code }: Option) => JSON.stringify([text, code]);
  for (const option of options)
    shared.set(labelOf(option), (shared.get(labelOf(option)) ?? 0) + 1);
  const detailsOf = (option: Option) =>
    [
      option.code !== option.text && option.code,
      (shared.get(labelOf(option)) ?? 0) > 1 && option.identity,
      option.preselected && t("preselected"),
      option.unlisted && t("optionUnlisted"),
    ]
      .filter(Boolean)
      .join(", ");
  return (
    <div className="anvil-overview-options">
      {reference !== undefined && (
        <p>
          {t("optionsFrom")}{" "}
          {title.text !== undefined && (
            <>
              <span lang={title.lang} dir="auto">
                {title.text}
              </span>
              {", "}
            </>
          )}
          {reference}
        </p>
      )}
      {notes.length > 0 && <p>{notes.join(" ")}</p>}
      {listed.length > 0 && (
        <ul role="list" aria-label={t("answerOptions")}>
          {listed.map((option, index) => {
            const details = detailsOf(option);
            return (
              // The entries only change together with the questionnaire.
              // eslint-disable-next-line @eslint-react/no-array-index-key
              <li key={index}>
                <span lang={option.lang} dir="auto">
                  {option.text}
                </span>
                {details && ` (${details})`}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
