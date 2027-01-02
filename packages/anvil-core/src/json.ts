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

/** The object entries of a list that may hold anything, each with its index in the list. */
export const indexedObjectsOf = <T>(
  list: unknown,
): Array<[index: number, entry: T]> =>
  Array.isArray(list) ?
    list.flatMap((entry, index): Array<[number, T]> =>
      isObject<T>(entry) ? [[index, entry]] : [],
    )
  : [];

interface ExactDecimal {
  negative: boolean;
  /** The significant digits, without leading or trailing zeros; empty for zero. */
  digits: string;
  /** The value is `0.digits × 10^exponent`. */
  exponent: number;
}

/** A JSON number's spelling as an exact decimal, or undefined when it is not one. */
const exactDecimal = (raw: string): ExactDecimal | undefined => {
  const match = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match) return undefined;
  const [, sign = "", whole = "", fraction = "", exponent = "0"] = match;
  if (whole.length + fraction.length === 0) return undefined;
  const all = whole + fraction;
  const leading = all.length - all.replace(/^0+/, "").length;
  let end = all.length;
  while (end > leading && all[end - 1] === "0") end--;
  const digits = all.slice(leading, end);
  return {
    negative: sign === "-" && digits !== "",
    digits,
    exponent: digits ? Number(exponent) + whole.length - leading : 0,
  };
};

/**
 * A JSON number's spelling as text that is equal for spellings of the same decimal value, such
 * as `80` and `80.0`, or undefined when it is not a number.
 */
export const decimalValueText = (raw: string): string | undefined => {
  const decimal = exactDecimal(raw);
  return (
    decimal &&
    `${decimal.negative ? "-" : ""}0.${decimal.digits}e${decimal.exponent}`
  );
};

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

/**
 * The exact order of two JSON number spellings, such as `80` and `80.00000000000000001`: -1, 0
 * or 1, or undefined when either is not a number.
 */
export const compareDecimalText = (
  left: string,
  right: string,
): number | undefined => {
  const a = exactDecimal(left);
  const b = exactDecimal(right);
  if (!a || !b) return undefined;
  const magnitude = (): number => {
    if (!b.digits) return a.digits ? 1 : 0;
    if (!a.digits) return -1;
    if (a.exponent !== b.exponent) return a.exponent > b.exponent ? 1 : -1;
    const length = Math.max(a.digits.length, b.digits.length);
    const x = a.digits.padEnd(length, "0");
    const y = b.digits.padEnd(length, "0");
    if (x === y) return 0;
    return x > y ? 1 : -1;
  };
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const order = magnitude();
  return a.negative ? -order : order;
};
