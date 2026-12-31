//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Coding,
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

/**
 * The translation for a reader: into the language as written, compared without regard to case as
 * in the Grove FHIR guide, then into the same locale written another way, then into its primary
 * language. The first translation of each language decides, even when it is blank.
 */
const translationFor = (
  metadata: unknown,
  locale: Intl.Locale,
): string | undefined => {
  const entries = textTranslations({ _text: metadata }, "text");
  const written = writtenTags.get(locale) ?? locale.toString();
  const matches: Array<(language: string) => boolean> = [
    (language) => sameLanguage(language, written),
    (language) => previewLocale(language)?.toString() === locale.toString(),
    (language) => previewLocale(language)?.toString() === locale.language,
  ];
  return matches
    .map((match) => entries.find(({ language }) => match(language))?.content)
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
