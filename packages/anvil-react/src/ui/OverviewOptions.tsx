//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  composeCodings,
  type EditorDocument,
  expansionEntries,
  getChoice,
  hasItemControl,
  initialAnswerEntries,
  INITIAL_VALUE_TYPES,
  isObject,
  type ItemData,
  objectsOf,
  omittedStartingValues,
  type Extension,
  type QuestionnaireAnswerOption,
  STANDARD_EXTENSIONS,
  type ValueSet,
  valueSetCodings,
  valuesEqual,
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
import {
  type Detail,
  distinguished,
  listOf,
  NO_DISPLAY,
  type Option,
  OptionLabel,
  optionSource,
  readOption,
  textOf,
} from "./options";

/** How many options of one question are listed, and how many preselected ones after those. */
const LISTED = 30;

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
      return item.repeats === true;
    case "integer":
    case "decimal":
      return !hasItemControl(item, "slider");
    default:
      return true;
  }
};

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
  const read = objectsOf<ValueSetExpansionEntry>(entries);
  // A heading without a code groups codes and is none, and a nested `contains` that is not
  // a list states codes that cannot be read.
  const stated =
    entries.length -
    read.filter(({ abstract, code }) => abstract === true && code === undefined)
      .length +
    read.filter(
      ({ contains }) => contains !== undefined && !Array.isArray(contains),
    ).length;
  // Any stated offset, also 0 for the first page, says that the expansion is paged.
  const isPage =
    offset !== undefined ||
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
      // Grove offers only the first level of an expansion.
      objectsOf<ValueSetExpansionEntry>(entries).some(
        ({ abstract, inactive, contains }) =>
          abstract === true ||
          inactive === true ||
          (Array.isArray(contains) && contains.length > 0),
      ) ||
      // A total below the codes listed contradicts them.
      (total !== undefined && total < stated) ||
      lacksComposed(valueSet),
  };
};

/** Whether `compose` has rules beyond the codes it names: exclusions, filters, whole systems or other value sets. */
const hasComposeRules = ({ compose }: ValueSet): boolean =>
  listOf(compose?.exclude).length > 0 ||
  objectsOf<ValueSetInclude>(listOf(compose?.include)).some(
    ({ concept, filter, valueSet }) =>
      listOf(concept).length === 0 ||
      listOf(filter).length > 0 ||
      listOf(valueSet).length > 0,
  );

/** Whether `compose` names a code that the expansion does not list, or has further rules. */
const lacksComposed = (valueSet: ValueSet): boolean => {
  if (hasComposeRules(valueSet)) return true;
  const key = ({ system, code }: { system?: unknown; code?: unknown }) =>
    JSON.stringify([system, code]);
  const listed = new Set(
    valueSetCodings(valueSet).map((coding) => key(coding)),
  );
  return composeCodings(valueSet).some((coding) => !listed.has(key(coding)));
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
      hasComposeRules(valueSet),
  };
};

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
  const used = item.repeats === true ? entries : entries.slice(0, 1);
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
    for (const option of item.repeats === true ? equal : equal.slice(0, 1))
      selected.add(option);
    if (equal.length === 0)
      others.push({
        // As Preview starts with it, with the translations of the authored element.
        ...(readOption(
          { ...source, [`value${answer.type}`]: answer.value },
          reader,
          INITIAL_VALUE_TYPES,
        ) ?? {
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
  const options = own.map((option, index): Option => {
    const read: Option = readOption(option, reader) ?? {
      ...NO_DISPLAY,
      text: t("optionUnreadable", { number: index + 1 }),
    };
    return {
      ...read,
      preselected: starting.selected.has(option),
      // As in Preview, a coded option of a question with several answers.
      exclusive:
        item.repeats === true &&
        getChoice(option, "value")?.type === "Coding" &&
        objectsOf<Extension>(option.extension).find(
          ({ url }) => url === STANDARD_EXTENSIONS.optionExclusive,
        )?.valueBoolean === true,
    };
  });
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
  { valueSet, entries, reader }: ReturnType<typeof optionSource>,
  title: ReaderText,
  context: Context,
): Offer => {
  const { item, t } = context;
  const starting = startingAnswers(entries, context);
  const options = entries.flatMap((option): Option[] => {
    const text = readOption(option, reader);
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
  notes.push(
    ...untranslatedNotes([title, ...options, ...others], {
      ...context,
      reader,
    }),
  );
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

/** The answer options of a question, or the value set they come from with the codes it lists. */
export const OverviewOptions = (props: Context) => {
  const { item, document, reader, t } = props;
  const source = optionSource(item, document, reader);
  const { own, valueSet } = source;
  const hasValueSet = item.answerValueSet !== undefined;
  // Any question can start with an answer that Grove changes, leaves out or cannot open.
  const omitted = omittedStartingValues(item, document.root);
  const refused = omitted.filter((entry) => entry.refused).length;
  const starts = [
    ...(refused > 0 ? [t("startRefused", { count: refused })] : []),
    ...(omitted.length > refused ?
      [t("startChanged", { count: omitted.length - refused })]
    : []),
  ];
  // A question takes one answer unless it repeats; a group or display item takes none.
  const several =
    item.repeats === true && item.type !== "group" && item.type !== "display";
  if (!isChoice(item)) {
    const unused = own.length > 0 || hasValueSet;
    // A question of another type can offer options of its own, but no value set.
    if (own.length === 0 || !usesOptions(item))
      return unused || starts.length > 0 || several ?
          <div className="anvil-overview-options">
            {several && <p>{t("answersSeveral")}</p>}
            {unused && <p>{t("optionsUnused")}</p>}
            {starts.length > 0 && <p>{starts.join(" ")}</p>}
          </div>
        : null;
  }

  const fromValueSet = own.length === 0 && hasValueSet;
  const titleKey = textOf(valueSet?.title) === undefined ? "name" : "title";
  const title = readerText(
    valueSet?.[titleKey],
    valueSet?.[`_${titleKey}`],
    source.reader,
  );
  let offer = emptyOffer;
  if (own.length > 0) offer = (context) => ownOffer(own, context);
  else if (fromValueSet)
    offer = (context) => valueSetOffer(source, title, context);
  const { options, total, notes } = offer(props);
  if (several) notes.unshift(t("answersSeveral"));
  notes.push(...starts);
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
              ...(option.exclusive ? [{ text: t("optionExclusive") }] : []),
              ...(option.unlisted ? [{ text: t("optionUnlisted") }] : []),
              ...(option.codeMissing ? [{ text: t("optionNoCode") }] : []),
            ];
            return (
              // The entries only change together with the questionnaire.
              // eslint-disable-next-line @eslint-react/no-array-index-key
              <li key={index}>
                <OptionLabel text={option} details={added} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
