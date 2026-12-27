//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  getExtensions,
  objectsOf,
  type Extension,
  isObject,
} from "@schmiedmayerlab/anvil-core";
import { type PreviewItemProps } from "../plugins/types";

const TRANSLATION = "http://hl7.org/fhir/StructureDefinition/translation";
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

const translations = (metadata: unknown): Map<string, string> => {
  if (!isObject(metadata)) return new Map();
  const contentByLanguage = new Map<string, string>();
  for (const translation of getExtensions(metadata, TRANSLATION)) {
    const parts = objectsOf<Extension>(translation.extension);
    const tag = previewLocale(
      parts.find((part) => part.url === "lang")?.valueCode,
    );
    const content = parts.find((part) => part.url === "content")?.valueString;
    if (
      tag &&
      typeof content === "string" &&
      content &&
      !contentByLanguage.has(tag.baseName)
    )
      contentByLanguage.set(tag.baseName, content);
  }
  return contentByLanguage;
};

export const translationLanguages = (metadata: unknown): string[] => [
  ...translations(metadata).keys(),
];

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
    if (text !== undefined) return text;
    tag = tag.slice(0, Math.max(0, tag.lastIndexOf("-")));
  }
  return fallback;
};
