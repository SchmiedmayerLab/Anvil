//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { Element, Extension } from './types';
import { choiceKeys } from './values';

/** First extension with the given URL, if any. */
export function getExtension(el: Element | undefined, url: string): Extension | undefined {
  return Array.isArray(el?.extension) ? el.extension.find((e) => e?.url === url) : undefined;
}

export function getExtensions(el: Element | undefined, url: string): Extension[] {
  return Array.isArray(el?.extension) ? el.extension.filter((e) => e?.url === url) : [];
}

/** The `value[x]` of the first extension with the given URL. */
export function getExtensionValue<T = unknown>(
  el: Element | undefined,
  url: string,
  valueType?: string,
): T | undefined {
  const ext = getExtension(el, url);
  if (!ext) return undefined;
  if (valueType) return ext[`value${valueType}`] as T | undefined;
  const key = choiceKeys(ext, 'value')[0];
  return key ? (ext[key] as T) : undefined;
}

/**
 * Set (or, when `value` is undefined, remove) a single-valued extension in place.
 * Keeps the extension's position and any other properties (e.g. `id`) it had.
 * Removes the `extension` array when it becomes empty.
 */
export function setExtensionValue(el: Element, url: string, valueType: string, value: unknown): void {
  const list = el.extension ?? [];
  const index = list.findIndex((e) => e.url === url);
  if (value === undefined || value === null || value === '') {
    if (index >= 0) list.splice(index, 1);
  } else if (index >= 0) {
    const ext = list[index]!;
    for (const k of choiceKeys(ext, 'value')) delete ext[k];
    ext[`value${valueType}`] = value;
  } else {
    list.push({ url, [`value${valueType}`]: value });
  }
  if (list.length > 0) el.extension = list;
  else delete el.extension;
}

/** Remove every extension with the given URL, in place. */
export function removeExtension(el: Element, url: string): void {
  if (!el.extension) return;
  el.extension = el.extension.filter((e) => e.url !== url);
  if (el.extension.length === 0) delete el.extension;
}
