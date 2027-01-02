//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { isObject } from "@schmiedmayerlab/anvil-core";

/**
 * The entries of a list from an imported questionnaire, which may hold anything.
 * An entry that is not an object reads as an empty one, so its row can be edited or removed.
 */
export const entriesOf = <T extends object>(list: unknown): T[] =>
  Array.isArray(list) ?
    list.map((entry) => (isObject<T>(entry) ? entry : ({} as T)))
  : [];

/** The entry of a draft list to edit; one that is not an object becomes an empty object first. */
export const entryAt = <T extends object>(
  list: T[] | undefined,
  index: number,
): T | undefined => {
  if (!list || index >= list.length) return undefined;
  if (!isObject(list[index])) list[index] = {} as T;
  return list[index];
};
