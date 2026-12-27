//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Coding,
  type EditorDocument,
  formatValue,
  getChoice,
  type ItemData,
  objectsOf,
  type QuestionnaireAnswerOption,
  resolveValueSet,
  UCUM_SYSTEM,
  type ValueSet,
  valueSetCodings,
  type ValueSetInclude,
} from "@schmiedmayerlab/anvil-core";
import { useId } from "react";
import {
  type ReaderLanguage,
  readerText,
  type ReaderText,
} from "../preview/language";
import { type UiText } from "./locale";

/** How many options of one question are listed. */
const LISTED = 30;

interface OptionText extends ReaderText {
  code?: string;
}

const codingOption = (
  { system, code, display, _display }: Coding,
  reader: ReaderLanguage,
): OptionText => {
  // UCUM displays are the same in every language.
  const text = readerText(
    display,
    system === UCUM_SYSTEM ? undefined : _display,
    reader,
  );
  return text.text ?
      { ...text, code }
    : { text: code, lang: undefined, translated: true };
};

const answerOption = (
  option: QuestionnaireAnswerOption,
  reader: ReaderLanguage,
): OptionText | undefined => {
  const value = getChoice(option, "value");
  if (value?.type === "Coding")
    return codingOption(value.value as Coding, reader);
  if (value?.type === "String")
    return readerText(value.value, option._valueString, reader);
  return (
    value && {
      text: formatValue(value.type, value.value),
      lang: undefined,
      translated: true,
    }
  );
};

/** Whether a value set lists every code it offers, and no code that it excludes. */
const listsAllCodes = (
  { compose, expansion }: ValueSet,
  codes: number,
): boolean => {
  if (objectsOf(expansion?.contains).length > 0)
    return typeof expansion?.total !== "number" || expansion.total <= codes;
  return (
    objectsOf(compose?.exclude).length === 0 &&
    objectsOf<ValueSetInclude>(compose?.include).every(
      ({ concept, filter, valueSet }) =>
        objectsOf(concept).length > 0 && !filter && !valueSet,
    )
  );
};

/** The answer options of a question, or the value set they come from with the codes it lists. */
export const OverviewOptions = ({
  item,
  document,
  reader,
  t,
}: {
  item: ItemData;
  document: EditorDocument;
  reader: ReaderLanguage;
  t: UiText;
}) => {
  const noteId = useId();
  const own = objectsOf<QuestionnaireAnswerOption>(item.answerOption);
  const { answerValueSet } = item;
  let options: OptionText[];
  const notes: string[] = [];
  if (own.length > 0)
    options = own.map(
      (option, index) =>
        answerOption(option, reader) ?? {
          text: t("option", { number: index + 1 }),
          lang: undefined,
          translated: true,
        },
    );
  else if (typeof answerValueSet === "string" && answerValueSet !== "") {
    const valueSet = resolveValueSet(document.root, answerValueSet);
    const codings = valueSet ? valueSetCodings(valueSet) : [];
    const title = readerText(
      valueSet?.title ?? valueSet?.name,
      valueSet?._title,
      reader,
    ).text;
    const name = title ? `${title} (${answerValueSet})` : answerValueSet;
    options = codings.map((coding) => codingOption(coding, reader));
    notes.push(
      t(codings.length > 0 ? "valueSetOptions" : "valueSetUnlisted", { name }),
    );
    if (
      valueSet &&
      codings.length > 0 &&
      !listsAllCodes(valueSet, codings.length)
    )
      notes.push(t("valueSetPartial"));
  } else return null;
  if (options.length > LISTED)
    notes.push(t("optionsListed", { listed: LISTED, count: options.length }));
  return (
    <div className="anvil-overview-options">
      <p id={noteId} className={notes.length > 0 ? undefined : "sr-only"}>
        {notes.join(" ") || t("answerOptions")}
      </p>
      {options.length > 0 && (
        <ul role="list" aria-labelledby={noteId}>
          {options.slice(0, LISTED).map(({ text, lang, code }, index) => (
            // The rows only change together with the questionnaire.
            // eslint-disable-next-line @eslint-react/no-array-index-key
            <li key={index}>
              <span lang={lang} dir="auto">
                {text}
              </span>
              {code && code !== text && ` (${code})`}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
