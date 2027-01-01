//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Coding,
  documentTexts,
  type EditorDocument,
  sameLanguage,
  textTranslations,
  UCUM_SYSTEM,
} from "@schmiedmayerlab/anvil-core";
import { type PreviewItemProps } from "../plugins/types";

const RTL_SCRIPTS = new Set(
  "Adlm Arab Hebr Mand Mend Nkoo Rohg Samr Syrc Thaa Yezi".split(" "),
);

/** The tag each locale was made from; `Intl.Locale` writes some tags another way, such as `tl` as `fil`. */
const writtenTags = new WeakMap<Intl.Locale, string>();

/** The language tag a locale was made from, which names its translations. */
export const localeTag = (locale: Intl.Locale): string =>
  writtenTags.get(locale) ?? locale.toString();

export const previewLocale = (language: unknown): Intl.Locale | undefined => {
  if (typeof language !== "string") return undefined;
  try {
    const locale = new Intl.Locale(language);
    writtenTags.set(locale, language);
    return locale;
  } catch {
    return undefined;
  }
};

/** The name of a language tag in the UI language, followed by the tag, such as `Deutsch (de)`. */
export const languageName = (tag: string, uiLocale: string): string => {
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames([uiLocale], { type: "language" }).of(tag);
  } catch {
    /* show the tag alone */
  }
  return name && name !== tag ? `${name} (${tag})` : tag;
};

export const previewDirection = (locale: Intl.Locale): "rtl" | "ltr" =>
  RTL_SCRIPTS.has(locale.maximize().script ?? "") ? "rtl" : "ltr";

/** The direction of a question's controls: that of the translation, else of the source language. */
export const controlDirection = ({
  locale,
  document,
}: Pick<PreviewItemProps, "locale" | "document">):
  "rtl" | "ltr" | undefined => {
  const shown = locale ?? previewLocale(document.root.language);
  return shown && previewDirection(shown);
};

/** A language tag in canonical form, in which a former tag such as `iw` is `he`; an invalid tag stays as written. */
const canonicalTag = (tag: string): string => {
  try {
    return Intl.getCanonicalLocales(tag)[0] ?? tag;
  } catch {
    return tag;
  }
};

/** Whether two locales name the same language tag in canonical form. */
export const sameTag = (left: Intl.Locale, right: Intl.Locale): boolean =>
  sameLanguage(canonicalTag(localeTag(left)), canonicalTag(localeTag(right)));

/**
 * The reader of a contained value set's texts. A value set in a language of its own is read in the
 * questionnaire's language unless the reader asks for another, and not translated when it is
 * written in the language it is read in.
 */
export const valueSetReader = (
  valueSetLanguage: unknown,
  questionnaireLanguage: unknown,
  locale: Intl.Locale | undefined,
): Intl.Locale | undefined => {
  const own = previewLocale(valueSetLanguage);
  if (!own) return locale;
  const reader = locale ?? previewLocale(questionnaireLanguage);
  return reader && !sameTag(reader, own) ? reader : undefined;
};

/**
 * The translation for a reader: into the reader's language, then into its primary language. Each
 * tag is compared without regard to case, first as written and then in canonical form, so that a
 * translation into a former tag such as `iw` serves a reader of `he`, while a questionnaire with
 * both `tl` and `fil`, which are one language in canonical form, keeps them apart. The first
 * translation of each language decides, even when it is blank.
 */
const translationFor = (
  metadata: unknown,
  locale: Intl.Locale,
): string | undefined =>
  translationAmong(textTranslations({ _text: metadata }, "text"), locale);

/** The translation for a reader among the first translation of each language, as `translationFor` picks it. */
const translationAmong = (
  entries: ReadonlyArray<{ language: string; content: string | undefined }>,
  locale: Intl.Locale,
): string | undefined => {
  const written = localeTag(locale);
  return [written, written.split("-")[0] ?? written]
    .map((tag) => {
      const canonical = canonicalTag(tag);
      return (
        entries.find(({ language }) => sameLanguage(language, tag)) ??
        entries.find(({ language }) =>
          sameLanguage(canonicalTag(language), canonical),
        )
      )?.content;
    })
    .find((text) => text?.trim());
};

/** Read a FHIR primitive translation without changing the source value. */
export const previewText = (
  value: unknown,
  metadata: unknown,
  locale?: Intl.Locale,
): string | undefined => {
  if (typeof value !== "string") return undefined;
  const translation =
    locale && value.trim() ? translationFor(metadata, locale) : undefined;
  return translation ?? value;
};

/** The display of a Coding for a reader. UCUM displays are the same in every language. */
export const codingText = (
  { system, display, _display }: Coding,
  locale?: Intl.Locale,
): string | undefined =>
  previewText(display, system === UCUM_SYSTEM ? undefined : _display, locale);

/** The language a reader asked for and the one the questionnaire is written in. */
export interface ReaderLanguage {
  language?: Intl.Locale;
  source?: Intl.Locale;
}

export interface ReaderText {
  text: string | undefined;
  /** The language tag of `text`, when it is known. */
  lang: string | undefined;
  /** False when `text` is the source text because it has no translation for the reader. */
  translated: boolean;
}

/** Source text in German serves a reader of Austrian German, and the other way around. */
const readsSource = ({ language, source }: ReaderLanguage): boolean => {
  if (!language) return true;
  const requested = `${language.baseName}-`;
  const written = `${source?.baseName ?? ""}-`;
  return requested.startsWith(written) || written.startsWith(requested);
};

/** A FHIR primitive in the reader's language, or its source text marked as untranslated. */
export const readerText = (
  value: unknown,
  metadata: unknown,
  { language, source }: ReaderLanguage,
): ReaderText => {
  const text =
    typeof value === "string" && value.trim() ? value.trim() : undefined;
  const own = { text, lang: source?.baseName, translated: true };
  // The language the questionnaire is written in reads its own text, not a translation. Tags
  // compare whole, as Preview lists them, so `he-x-formal` has translations of its own in `he`.
  if (!text || !language || (source && sameTag(language, source))) return own;
  const translation = translationFor(metadata, language)?.trim();
  if (translation)
    return { text: translation, lang: language.baseName, translated: true };
  return { ...own, translated: readsSource({ language, source }) };
};

/** How many texts of each item, by uid, a participant sees without a translation for the reader. */
export const untranslatedTexts = (
  document: EditorDocument,
  reader: ReaderLanguage,
): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  if (readsSource(reader)) return counts;
  const { language } = reader;
  for (const { itemUid, translations } of documentTexts(document)) {
    const translated =
      language !== undefined &&
      translationAmong(
        [...translations].map(([tag, content]) => ({ language: tag, content })),
        language,
      ) !== undefined;
    if (itemUid && !translated)
      counts.set(itemUid, (counts.get(itemUid) ?? 0) + 1);
  }
  return counts;
};
