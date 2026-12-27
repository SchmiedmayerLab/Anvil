//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { isObject, objectsOf } from "../json";
import type { Element, Extension } from "./types";
import { choiceKeys } from "./values";

/** First extension with the given URL, if any. */
export const getExtension = (
  el: Element | undefined,
  url: string,
): Extension | undefined =>
  // Imported JSON can hold anything, so entries that are not objects are skipped.
  objectsOf<Extension>(el?.extension).find(
    (extension) => extension.url === url,
  );

export const getExtensions = (
  el: Element | undefined,
  url: string,
): Extension[] =>
  objectsOf<Extension>(el?.extension).filter(
    (extension) => extension.url === url,
  );

/** Whether any element of a JSON value carries an extension with the given URL. */
export const carriesExtension = (node: unknown, url: string): boolean => {
  if (Array.isArray(node))
    return node.some((child) => carriesExtension(child, url));
  if (!isObject(node)) return false;
  return (
    getExtension(node, url) !== undefined ||
    Object.values(node).some((child) => carriesExtension(child, url))
  );
};

/** The `value[x]` of the first extension with the given URL. */
export const getExtensionValue = <T = unknown>(
  el: Element | undefined,
  url: string,
  valueType?: string,
): T | undefined => {
  const ext = getExtension(el, url);
  if (!ext) return undefined;
  if (valueType) return ext[`value${valueType}`] as T | undefined;
  const key = choiceKeys(ext, "value")[0];
  return key ? (ext[key] as T) : undefined;
};

/**
 * Set (or, when `value` is undefined, remove) a single-valued extension in place.
 * Keeps the extension's position and any other properties (e.g. `id`) it had.
 * Removes the `extension` array when it becomes empty.
 */
export const setExtensionValue = (
  el: Element,
  url: string,
  valueType: string,
  value: unknown,
): void => {
  const list = el.extension ?? [];
  const index = list.findIndex((extension) => extension.url === url);
  const ext = list[index];
  if (value === undefined || value === null || value === "") {
    if (index >= 0) list.splice(index, 1);
  } else if (ext) {
    for (const k of choiceKeys(ext, "value")) Reflect.deleteProperty(ext, k);
    ext[`value${valueType}`] = value;
  } else {
    list.push({ url, [`value${valueType}`]: value });
  }
  if (list.length > 0) el.extension = list;
  else delete el.extension;
};

/** Remove every extension with the given URL, in place. */
export const removeExtension = (el: Element, url: string): void => {
  if (!el.extension) return;
  el.extension = el.extension.filter((extension) => extension.url !== url);
  if (el.extension.length === 0) delete el.extension;
};
