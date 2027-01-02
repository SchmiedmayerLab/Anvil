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
): string | undefined => {
  const entries = textTranslations({ _text: metadata }, "text");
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
