//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/** Helpers for JSON whose shape is not guaranteed (imports can contain anything). */

/** A plain JSON object (not null, not an array). Pass `T` to narrow to a known shape. */
export const isObject = <T = Record<string, unknown>>(
  value: unknown,
): value is T =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The object entries of a list that may hold anything; empty when it is not a list. */
export const objectsOf = <T>(list: unknown): T[] =>
  Array.isArray(list) ? list.filter((x): x is T => isObject(x)) : [];

/** Whether the JSON spelling of a number retains the decimal value from a text input. */
export const preservesDecimal = (text: string, value: number): boolean => {
  if (!Number.isFinite(value)) return false;
  const normalize = (raw: string): string | undefined => {
    const match = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw);
    if (!match) return undefined;
    const [, sign = "", whole = "", fraction = "", exponent = "0"] = match;
    if (whole.length + fraction.length === 0) return undefined;
    const digits = (whole + fraction).replace(/^0+/, "");
    if (!digits) return sign + "0";
    let end = digits.length;
    while (digits[end - 1] === "0") end--;
    const power = Number(exponent) - fraction.length + digits.length - end;
    return `${sign}${digits.slice(0, end)}e${power}`;
  };
  return normalize(text) === normalize(String(value));
};
