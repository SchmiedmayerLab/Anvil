//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  choiceKeys,
  type EditorDocument,
  expansionEntries,
  formatValue,
  getChoice,
  hasItemControl,
  initialAnswerEntries,
  isObject,
  type ItemData,
  objectsOf,
  type QuestionnaireAnswerOption,
  resolveValueSet,
  UCUM_SYSTEM,
  type ValueSet,
  valueSetCodings,
  valuesEqual,
  type ValueSetExpansionEntry,
  type ValueSetInclude,
} from "@schmiedmayerlab/anvil-core";
import { Fragment } from "react";
import {
  previewLocale,
  type ReaderLanguage,
  readerText,
  type ReaderText,
} from "../preview/language";
import { untranslatedNote } from "./FlowRows";
import { type UiText } from "./locale";

/** How many options of one question are listed, and how many preselected ones after those. */
const LISTED = 30;

interface Option extends ReaderText {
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
  /** A starting answer that is not among the options. */
  unlisted?: boolean;
}

const isChoice = ({ type }: ItemData): boolean =>
  type === "choice" || type === "open-choice";

/** Whether Preview shows the answer options of an item. */
const usesOptions = (item: ItemData): boolean => {
  switch (item.type) {
    case "display":
    case "group":
    case "quantity":
      return false;
    case "boolean":
      return !!item.repeats;
    case "integer":
    case "decimal":
      return !hasItemControl(item, "slider");
    default:
      return true;
  }
};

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
  return (
    text && {
      ...text,
      type: "Coding",
      code: textOf(code),
      identity: textOf(system),
    }
  );
};

/** The value of an answer option or a starting answer as text; undefined when it cannot be read. */
const readOption = (
  option: QuestionnaireAnswerOption,
  reader: ReaderLanguage,
) => {
  const choice = getChoice(option, "value");
  if (!choice || choiceKeys(option, "value").length > 1) return undefined;
  const { type, value } = choice;
  if (type === "String") {
    const text = named(readerText(value, option._valueString, reader));
    return (
      text && {
        ...text,
        type,
        identity: textOf(value),
        identityLang: reader.source?.baseName,
      }
    );
  }
  if (!isObject(value)) {
    const expected =
      type === "Integer" || type === "Decimal" ? "number" : "string";
    const text =
      typeof value === expected ?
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

const listOf = (value: unknown): unknown[] =>
  value === undefined ? [] : [value].flat();

/** A number of codes; undefined when it is not stated, or not as a number of codes. */
const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ?
    value
  : undefined;

const isExpansion = ({ expansion }: ValueSet): boolean =>
  objectsOf(expansion?.contains).length > 0;

/** How many codes an expansion states, and whether the list can differ from its options. */
const expansionExtent = (valueSet: ValueSet) => {
  const { offset, total: declared, parameter } = valueSet.expansion ?? {};
  const total = count(declared);
  const entries = expansionEntries(valueSet);
  const stated = entries.length;
  const isPage =
    (count(offset) ?? 0) > 0 ||
    listOf(parameter).some(
      (entry) =>
        isObject(entry) && (entry.name === "offset" || entry.name === "count"),
    );
  return {
    stated,
    // A page without the total number of codes does not say how many there are.
    total:
      total === undefined && isPage ? undefined : Math.max(stated, total ?? 0),
    isOpen:
      (isPage && total === undefined) ||
      [offset, declared].some(
        (value) => value !== undefined && count(value) === undefined,
      ) ||
      (count(offset) ?? 0) > 0 ||
      listOf(parameter).some(
        (entry) => isObject(entry) && entry.name === "filter",
      ) ||
      objectsOf<ValueSetExpansionEntry>(entries).some(
        ({ abstract, inactive }) => abstract === true || inactive === true,
      ),
  };
};

/** How many codes a value set states, and whether the list can differ from its options. */
const extentOf = (valueSet: ValueSet) => {
  if (isExpansion(valueSet)) return expansionExtent(valueSet);
  const { compose, expansion } = valueSet;
  const includes = listOf(compose?.include);
  const stated = includes.flatMap((include) =>
    isObject(include) ? listOf(include.concept) : [include],
  ).length;
  return {
    stated,
    total: stated,
    isOpen:
      // An expansion without readable codes, which leaves those of `compose`.
      listOf(expansion?.contains).length > 0 ||
      (expansion?.total !== undefined && expansion.total !== stated) ||
      listOf(compose?.exclude).length > 0 ||
      objectsOf<ValueSetInclude>(includes).some(
        ({ concept, filter, valueSet }) =>
          listOf(concept).length === 0 ||
          listOf(filter).length > 0 ||
          listOf(valueSet).length > 0,
      ),
  };
};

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
  /** How many options there are; undefined when the value set does not say. */
  total: number | undefined;
  notes: string[];
}

interface Context {
  item: ItemData;
  document: EditorDocument;
  reader: ReaderLanguage;
  t: UiText;
  locale: string;
}

/** Which of the options a question starts with, as Preview selects them, and its other starting answers. */
const startingAnswers = (
  options: readonly object[],
  { item, document, reader, t }: Context,
) => {
  const selected = new Set<object>();
  const others: Option[] = [];
  const entries = initialAnswerEntries(item, document.root);
  // A question with one answer starts with the first.
  const used = item.repeats ? entries : entries.slice(0, 1);
  const notes =
    entries.length > used.length ?
      [t("startingFirst", { count: entries.length })]
    : [];
  for (const { source, answer } of used) {
    const equal = options.filter((option) => {
      const value = getChoice(option, "value");
      return (
        value?.type === answer.type &&
        valuesEqual(answer.type, answer.value, value.value)
      );
    });
    // A question with one answer selects the first of equal options.
    for (const option of item.repeats ? equal : equal.slice(0, 1))
      selected.add(option);
    if (equal.length === 0)
      others.push({
        ...(readOption({ ...source }, reader) ?? {
          ...NO_DISPLAY,
          text: t("startUnreadable"),
        }),
        preselected: true,
      });
  }
  return { selected, others, notes };
};

/** Says how many of the texts have no translation, as a sentence. */
const untranslatedNotes = (
  texts: readonly ReaderText[],
  { reader, t, locale }: Context,
): string[] => {
  const missing = texts.filter(({ translated }) => !translated).length;
  return missing > 0 ?
      [`${untranslatedNote(missing, reader, t, locale)}.`]
    : [];
};

const ownOffer = (
  own: readonly QuestionnaireAnswerOption[],
  context: Context,
): Offer => {
  const { item, reader, t } = context;
  const starting = startingAnswers(own, context);
  const options = own.map((option, index): Option => ({
    ...(readOption(option, reader) ?? {
      ...NO_DISPLAY,
      text: t("optionUnreadable", { number: index + 1 }),
    }),
    preselected: starting.selected.has(option),
  }));
  const others = starting.others.map((other) => ({ ...other, unlisted: true }));
  const unreadable = options.filter(({ type }) => type === undefined).length;
  const notes = [...starting.notes];
  const reference: unknown = item.answerValueSet;
  if (typeof reference === "string")
    notes.push(t("optionsTwice", { reference }));
  else if (reference !== undefined) notes.push(t("valueSetUnreadable"));
  if (unreadable > 0) notes.push(t("optionsUnreadable", { count: unreadable }));
  // The row of the question counts its own texts, but not those of references and starting answers.
  const uncounted = options.filter(({ type }) => type === "Reference");
  notes.push(...untranslatedNotes([...uncounted, ...others], context));
  return { options: [...options, ...others], total: own.length, notes };
};

const valueSetOffer = (
  valueSet: ValueSet | undefined,
  title: ReaderText,
  context: Context,
): Offer => {
  const { item, t, reader } = context;
  const codings = (valueSet ? valueSetCodings(valueSet) : []).map(
    (valueCoding) => ({ valueCoding }),
  );
  const starting = startingAnswers(codings, context);
  const own = readerOf(valueSet, reader);
  const options = codings.flatMap((option): Option[] => {
    const text = readOption(option, own);
    return text ?
        [{ ...text, preselected: starting.selected.has(option) }]
      : [];
  });
  const { stated, total, isOpen } =
    valueSet ? extentOf(valueSet) : { stated: 0, total: 0, isOpen: false };
  const notes = [...starting.notes];
  if (textOf(item.answerValueSet) === undefined)
    notes.push(t("valueSetUnreadable"));
  else if (stated === 0) notes.push(t("valueSetUnlisted"));
  else {
    if (stated > options.length)
      notes.push(t("codesUnreadable", { count: stated - options.length }));
    if (isOpen) notes.push(t("valueSetRules"));
  }
  const others = starting.others.map((other) => ({
    ...other,
    unlisted: stated > 0,
  }));
  // The row of the question counts its own texts, but not those of a value set.
  notes.push(...untranslatedNotes([title, ...options, ...others], context));
  return { options: [...options, ...others], total, notes };
};

/** A question without options of its own or a value set; it can still start with an answer. */
const emptyOffer = (context: Context): Offer => {
  const { others: options, notes } = startingAnswers([], context);
  return {
    options,
    total: 0,
    notes: [
      context.t("noOptions"),
      ...notes,
      ...untranslatedNotes(options, context),
    ],
  };
};

interface Detail {
  text: string;
  lang?: string;
}

/** What is shown after the text of each option: its code, and what else tells it apart from the others. */
const distinguished = (options: readonly Option[]): Detail[][] => {
  const steps: Array<(option: Option) => Detail | undefined> = [
    ({ text, code }) =>
      code === undefined || code === text ? undefined : { text: code },
    ({ text, identity, identityLang }) =>
      identity === undefined || identity === text ?
        undefined
      : { text: identity, lang: identityLang },
    ({ type }) => (type === undefined ? undefined : { text: type }),
  ];
  const details = options.map((): Detail[] => []);
  const labels = () =>
    options.map(({ text }, index) =>
      // As a page shows them, where white space has no length.
      JSON.stringify([
        text.replaceAll(/\s+/g, " "),
        details[index]?.map((detail) => detail.text),
      ]),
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

/** The answer options of a question, or the value set they come from with the codes it lists. */
export const OverviewOptions = (props: Context) => {
  const { item, document, reader, t } = props;
  const own = objectsOf<QuestionnaireAnswerOption>(item.answerOption);
  const hasValueSet = item.answerValueSet !== undefined;
  if (!isChoice(item)) {
    if (own.length === 0 && !hasValueSet) return null;
    // A question of another type can offer options of its own, but no value set.
    if (own.length === 0 || !usesOptions(item))
      return (
        <div className="anvil-overview-options">
          <p>{t("optionsUnused")}</p>
        </div>
      );
  }

  const fromValueSet = own.length === 0 && hasValueSet;
  const valueSet =
    fromValueSet ?
      resolveValueSet(document.root, item.answerValueSet)
    : undefined;
  const titleKey = textOf(valueSet?.title) === undefined ? "name" : "title";
  const title = readerText(
    valueSet?.[titleKey],
    valueSet?.[`_${titleKey}`],
    readerOf(valueSet, reader),
  );
  let offer = emptyOffer;
  if (own.length > 0) offer = (context) => ownOffer(own, context);
  else if (fromValueSet)
    offer = (context) => valueSetOffer(valueSet, title, context);
  const { options, total, notes } = offer(props);
  const details = distinguished(options);
  const preselected = options.flatMap((option, index) =>
    option.preselected ? [index] : [],
  );
  const kept = new Set(
    preselected.filter((index) => index >= LISTED).slice(0, LISTED),
  );
  const listed = options.flatMap((option, index) =>
    index < LISTED || kept.has(index) ?
      [{ option, details: details[index] ?? [] }]
    : [],
  );
  const known = listed.filter(({ option }) => !option.unlisted).length;
  const isCut = options.length > listed.length;
  if (total === undefined && isCut)
    notes.push(t("optionsFirst", { count: known }));
  else if (total !== undefined && known > 0 && known < total)
    notes.push(t("optionsListed", { listed: known, count: total }));
  if (
    listed.filter(({ option }) => option.preselected).length <
    preselected.length
  )
    notes.push(t("optionsPreselected", { count: preselected.length }));

  return (
    <div className="anvil-overview-options">
      {fromValueSet && textOf(item.answerValueSet) !== undefined && (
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
          {item.answerValueSet}
        </p>
      )}
      {notes.length > 0 && <p>{notes.join(" ")}</p>}
      {listed.length > 0 && (
        <ul role="list" aria-label={t("answerOptions")}>
          {listed.map(({ option, details }, index) => {
            const added: Detail[] = [
              ...details,
              ...(option.preselected ? [{ text: t("preselected") }] : []),
              ...(option.unlisted ? [{ text: t("optionUnlisted") }] : []),
            ];
            return (
              // The entries only change together with the questionnaire.
              // eslint-disable-next-line @eslint-react/no-array-index-key
              <li key={index}>
                <span lang={option.lang} dir="auto">
                  {option.text}
                </span>
                {added.map(({ text, lang }, at) => (
                  // eslint-disable-next-line @eslint-react/no-array-index-key
                  <Fragment key={at}>
                    {at === 0 ? " (" : ", "}
                    <span lang={lang}>{text}</span>
                  </Fragment>
                ))}
                {added.length > 0 && ")"}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
