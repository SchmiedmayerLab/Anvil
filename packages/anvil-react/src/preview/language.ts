//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Coding,
  textTranslations,
  UCUM_SYSTEM,
} from "@schmiedmayerlab/anvil-core";
import { type PreviewItemProps } from "../plugins/types";

const RTL_SCRIPTS = new Set(
  "Adlm Arab Hebr Mand Mend Nkoo Rohg Samr Syrc Thaa Yezi".split(" "),
);

export const previewLocale = (language: unknown): Intl.Locale | undefined => {
  if (typeof language !== "string") return undefined;
  try {
    return new Intl.Locale(language);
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

/** The first translation of each language decides, as in the Grove FHIR guide, even when it is blank. */
const translations = (metadata: unknown): Map<string, string> => {
  const contentByLanguage = new Map<string, string>();
  for (const { language, content } of textTranslations(
    { _text: metadata },
    "text",
  )) {
    const tag = previewLocale(language)?.toString();
    if (tag && !contentByLanguage.has(tag))
      contentByLanguage.set(tag, content ?? "");
  }
  return contentByLanguage;
};

/** The translation for a reader: into the exact language, otherwise into its primary language. */
const translationFor = (
  metadata: unknown,
  locale: Intl.Locale,
): string | undefined => {
  const contentByLanguage = translations(metadata);
  return [locale.toString(), locale.language]
    .map((tag) => contentByLanguage.get(tag))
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
