//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Coding,
  isObject,
  textTranslations,
  UCUM_SYSTEM,
} from "@schmiedmayerlab/anvil-core";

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

/** The first translation of each language decides, as in the Grove FHIR guide, also a blank one. */
const translations = (metadata: unknown): Map<string, string> => {
  const contentByLanguage = new Map<string, string>();
  for (const { language, content } of textTranslations(
    { _text: metadata },
    "text",
  )) {
    const tag = previewLocale(language)?.baseName;
    if (tag && !contentByLanguage.has(tag))
      contentByLanguage.set(tag, content ?? "");
  }
  return contentByLanguage;
};

/** Read a FHIR primitive translation without changing the source value. */
export const previewText = (
  value: unknown,
  metadata: unknown,
  locale?: Intl.Locale,
): string | undefined => {
  const fallback = typeof value === "string" ? value : undefined;
  if (!locale || !isObject(metadata)) return fallback;
  const contentByLanguage = translations(metadata);
  let tag = locale.baseName;
  while (tag) {
    const text = contentByLanguage.get(tag);
    if (text?.trim()) return text;
    tag = tag.slice(0, Math.max(0, tag.lastIndexOf("-")));
  }
  return fallback;
};

/** The display of a Coding for a reader. UCUM publishes one display per code, in every language. */
export const codingText = (
  { system, display, _display }: Coding,
  locale?: Intl.Locale,
): string | undefined =>
  previewText(display, system === UCUM_SYSTEM ? undefined : _display, locale);
