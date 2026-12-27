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
  preselected: boolean;
}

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

const readCoding = (
  { system, code, display, _display }: Record<string, unknown>,
  reader: ReaderLanguage,
) => {
  // UCUM displays are the same in every language.
  const metadata = system === UCUM_SYSTEM ? undefined : _display;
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
  if (type === "String")
    return named(readerText(value, option._valueString, reader));
  if (!isObject(value))
    return typeof value === "string" || typeof value === "number" ?
        named(
          readerText(undefined, undefined, reader),
          formatValue(type, value),
        )
      : undefined;
  if (type === "Coding") return readCoding(value, reader);
  if (type !== "Reference") return undefined;
  const { reference, identifier, display, _display } = value;
  const target =
    textOf(reference) ??
    (isObject(identifier) ? textOf(identifier.value) : undefined);
  const text = named(readerText(display, _display, reader), target);
  return text && { ...text, identity: target };
};

/** The expansion entries of a value set, nested levels included. */
const expansionEntries = (entries: unknown): unknown[] =>
  (Array.isArray(entries) ? (entries as unknown[]) : []).flatMap((entry) => [
    entry,
    ...(isObject(entry) ? expansionEntries(entry.contains) : []),
  ]);

const isListed = (value: unknown) => Array.isArray(value) && value.length > 0;

/** How many codes a value set states, and whether rules beyond the stated codes decide its options. */
const extentOf = ({ compose, expansion }: ValueSet) => {
  if (objectsOf(expansion?.contains).length > 0) {
    const entries = expansionEntries(expansion?.contains);
    const { total, offset } = expansion ?? {};
    return {
      stated: entries.length,
      total: typeof total === "number" ? total : 0,
      hasRules:
        (typeof offset === "number" && offset > 0) ||
        objectsOf<ValueSetExpansionEntry>(entries).some(
          ({ abstract, inactive }) => abstract === true || inactive === true,
        ),
    };
  }
  const includes = objectsOf<ValueSetInclude>(compose?.include);
  return {
    stated: includes.flatMap(({ concept }) =>
      Array.isArray(concept) ? (concept as unknown[]) : [],
    ).length,
    total: 0,
    hasRules:
      isListed(compose?.exclude) ||
      includes.some(
        ({ concept, filter, valueSet }) =>
          !isListed(concept) || isListed(filter) || isListed(valueSet),
      ),
  };
};

const sameCoding = (left: Coding, right: unknown): boolean =>
  isObject(right) && left.code === right.code && left.system === right.system;

/** The Codings a choice question starts with. */
const startingCodings = (item: ItemData, document: EditorDocument): Coding[] =>
  item.type === "choice" || item.type === "open-choice" ?
    initialAnswerEntries(item, document.root).flatMap(({ answer }) =>
      answer.type === "Coding" && isObject<Coding>(answer.value) ?
        [answer.value]
      : [],
    )
  : [];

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

const ownOffer = (
  own: readonly QuestionnaireAnswerOption[],
  { item, document, reader, t }: Context,
): Offer => {
  const starting = startingCodings(item, document);
  return {
    options: own.map((option, index) => ({
      ...(readOption(option, reader) ?? {
        text: t("optionUnreadable", { number: index + 1 }),
        lang: undefined,
        translated: true,
      }),
      preselected:
        option.initialSelected === true ||
        starting.some((coding) => sameCoding(coding, option.valueCoding)),
    })),
    total: own.length,
    notes: item.answerValueSet === undefined ? [] : [t("optionsTwice")],
  };
};

const valueSetOffer = (
  valueSet: ValueSet | undefined,
  title: ReaderText,
  { item, document, reader, t, locale }: Context,
): Offer => {
  const starting = startingCodings(item, document);
  // Without the codes of the value set, only the starting answers are known.
  const codings = valueSet ? valueSetCodings(valueSet) : starting;
  const options = codings.flatMap((coding) => {
    const text = readCoding({ ...coding }, reader);
    const preselected = starting.some((other) => sameCoding(other, coding));
    return text ? [{ ...text, preselected }] : [];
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
  return { options, total: Math.max(options.length, total), notes };
};

/** The answer options of a question, or the value set they come from with the codes it lists. */
export const OverviewOptions = (props: Context) => {
  const { item, document, reader, t } = props;
  const own = objectsOf<QuestionnaireAnswerOption>(item.answerOption);
  if (own.length === 0 && item.answerValueSet === undefined) return null;
  if (item.type === "display" || item.type === "group")
    return (
      <div className="anvil-overview-options">
        <p>{t("optionsUnused")}</p>
      </div>
    );

  const reference = textOf(item.answerValueSet);
  const valueSet = resolveValueSet(document.root, reference);
  const title = readerText(
    valueSet?.title ?? valueSet?.name,
    valueSet?._title,
    reader,
  );
  const { options, total, notes } =
    own.length > 0 ?
      ownOffer(own, props)
    : valueSetOffer(valueSet, title, props);
  const listed = options.filter(
    ({ preselected }, index) => index < LISTED || preselected,
  );
  if (listed.length > 0 && listed.length < total)
    notes.push(t("optionsListed", { listed: listed.length, count: total }));

  const shared = new Map<string, number>();
  const labelOf = ({ text, code }: Option) => JSON.stringify([text, code]);
  for (const option of options)
    shared.set(labelOf(option), (shared.get(labelOf(option)) ?? 0) + 1);
  const detailsOf = (option: Option) =>
    [
      option.code !== option.text && option.code,
      (shared.get(labelOf(option)) ?? 0) > 1 && option.identity,
      option.preselected && t("preselected"),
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
