//
// This source file is part of the Anvil project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors
//
// SPDX-License-Identifier: MIT
//

/** Helpers for JSON whose shape is not guaranteed (imports can contain anything). */

/** A plain JSON object (not null, not an array). Pass `T` to narrow to a known shape. */
export function isObject<T = Record<string, unknown>>(value: unknown): value is T {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The object entries of a list that may hold anything; empty when it is not a list. */
export function objectsOf<T>(list: unknown): T[] {
  return Array.isArray(list) ? list.filter((x): x is T => isObject(x)) : [];
}
