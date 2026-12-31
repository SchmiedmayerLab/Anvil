//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { isObject } from "../json";

/** All `value[x]` suffixes this editor knows, longest first so prefix matching is unambiguous. */
const KNOWN_SUFFIXES: readonly string[] = [
  "Base64Binary",
  "CodeableConcept",
  "ContactDetail",
  "Contributor",
  "DataRequirement",
  "ParameterDefinition",
  "RelatedArtifact",
  "TriggerDefinition",
  "UsageContext",
  "SampledData",
  "Attachment",
  "Canonical",
  "DateTime",
  "Expression",
  "HumanName",
  "Identifier",
  "Annotation",
  "Instant",
  "Markdown",
  "PositiveInt",
  "UnsignedInt",
  "Quantity",
  "Reference",
  "Signature",
  "Boolean",
  "Decimal",
  "Integer",
  "Address",
  "Duration",
  "Distance",
  "Dosage",
  "Period",
  "Timing",
  "String",
  "Coding",
  "Range",
  "Ratio",
  "Count",
  "Money",
  "Meta",
  "Code",
  "Date",
  "Time",
  "Uuid",
  "Oid",
  "Uri",
  "Url",
  "Age",
  "Id",
];

/**
 * Find every `prefix[x]` key on an object, e.g. `choiceKeys(answerOption, 'value')`
 * returns `['valueCoding']`. Keys like `valueSet` would also match `value`, so only
 * keys whose suffix starts with an upper-case letter count.
 */
export const choiceKeys = (
  obj: object | undefined,
  prefix: string,
): string[] => {
  if (!obj) return [];
  return Object.keys(obj).filter(
    (k) =>
      k.startsWith(prefix) &&
      k.length > prefix.length &&
      /[A-Z]/.test(k[prefix.length] ?? ""),
  );
};

/** Read the single `prefix[x]` value of an object, e.g. `getChoice(option, 'value')`. */
export const getChoice = (
  obj: object | undefined,
  prefix: string,
): { type: string; key: string; value: unknown } | undefined => {
  const key = choiceKeys(obj, prefix)[0];
  if (!key || !obj) return undefined;
  return {
    type: key.slice(prefix.length),
    key,
    value: (obj as Record<string, unknown>)[key],
  };
};

/** Replace whatever `prefix[x]` value an object has with a new one (in place). */
export const setChoice = (
  obj: Record<string, unknown>,
  prefix: string,
  type: string | undefined,
  value: unknown,
): void => {
  for (const k of choiceKeys(obj, prefix)) Reflect.deleteProperty(obj, k);
  if (type !== undefined && value !== undefined)
    obj[`${prefix}${type}`] = value;
};

export const isKnownSuffix = (suffix: string): boolean =>
  KNOWN_SUFFIXES.includes(suffix);

/** A reasonable empty value for a freshly created `value[x]` of the given type. */
export const defaultValueFor = (type: string): unknown => {
  switch (type) {
    case "Boolean":
      return true;
    case "Decimal":
    case "Integer":
      return 0;
    case "Coding":
      return { code: "" };
    case "Quantity":
      return { value: 0 };
    case "Reference":
      return { reference: "" };
    case "Attachment":
      return { contentType: "text/plain" };
    default:
      return "";
  }
};

/** Human-readable summary of a choice value, used in outline rows and pickers. */
export const formatValue = (
  type: string | undefined,
  value: unknown,
): string => {
  if (value === undefined || value === null) return "";
  // Imported JSON can hold any value in any member.
  const member = (key: string) => {
    const part = isObject(value) ? value[key] : undefined;
    return typeof part === "string" ? part : undefined;
  };
  switch (type) {
    case "Coding": {
      const display = member("display");
      const code = member("code");
      if (!display) return code ?? "";
      return code ? `${display} (${code})` : display;
    }
    case "Quantity": {
      const number = isObject(value) ? value.value : undefined;
      return `${typeof number === "number" ? number : ""} ${member("unit") ?? member("code") ?? ""}`.trim();
    }
    case "Reference":
      return member("display") ?? member("reference") ?? "";
    case "Attachment":
      return (
        member("title") ??
        member("url") ??
        member("contentType") ??
        "attachment"
      );
    default:
      return formatPlainValue(value);
  }
};

/** A value of a type without its own format: JSON for objects, the text of primitives. */
const formatPlainValue = (value: unknown): string => {
  switch (typeof value) {
    case "object":
      return JSON.stringify(value);
    case "string":
      return value;
    case "number":
    case "boolean":
    case "bigint":
      return String(value);
    default:
      return "";
  }
};

/**
 * A Quantity's unit as Grove records it: a code counts only together with a system,
 * and the unit text defaults to the code.
 */
const recordedUnit = (quantity: Record<string, unknown>) => {
  const system =
    typeof quantity.system === "string" && quantity.system !== "" ?
      quantity.system
    : undefined;
  const code =
    typeof quantity.code === "string" && quantity.code !== "" ?
      quantity.code
    : undefined;
  const unit = typeof quantity.unit === "string" ? quantity.unit : undefined;
  return {
    system,
    code: system === undefined ? undefined : code,
    text: unit ?? code,
  };
};

const isCoded = (unit: ReturnType<typeof recordedUnit>) =>
  unit.system !== undefined && unit.code !== undefined;

/** Whether a Quantity has both a unit system and a code. */
export const hasCodedQuantityUnit = (quantity: Record<string, unknown>) =>
  isCoded(recordedUnit(quantity));

/**
 * Whether a Quantity has a unit system or a code, also an empty one, without having both: neither
 * coded nor uncoded, so the guide equals and orders it with no other Quantity.
 */
export const hasPartialQuantityUnit = (quantity: Record<string, unknown>) =>
  !hasCodedQuantityUnit(quantity) &&
  (quantity.system !== undefined || quantity.code !== undefined);

/** Whether two strings are the same text, as Swift compares them. */
export const sameText = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" ?
    a.normalize() === b.normalize()
  : a === b;

/**
 * Whether two Quantities use the same unit, as Grove decides: coded units by system and
 * code, units without a system by their exact text, also when both have none. A coded
 * unit never matches an uncoded one, and a unit with a system but no code matches nothing.
 */
export const quantityUnitsMatch = (
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean => {
  const left = recordedUnit(a);
  const right = recordedUnit(b);
  if (isCoded(left) && isCoded(right))
    return left.system === right.system && left.code === right.code;
  return (
    left.system === undefined &&
    right.system === undefined &&
    left.text === right.text
  );
};

/** Structural equality for FHIR values. Coding identity uses the exact system and code. */
export const valuesEqual = (type: string, a: unknown, b: unknown): boolean => {
  if (type === "Coding") {
    return (
      isObject(a) &&
      isObject(b) &&
      typeof a.code === "string" &&
      a.code === b.code &&
      a.system === b.system
    );
  }
  if (type === "Quantity")
    return (
      isObject(a) &&
      isObject(b) &&
      a.value === b.value &&
      quantityUnitsMatch(a, b)
    );
  if (type === "Reference") {
    return (
      (a as { reference?: string } | undefined)?.reference ===
      (b as { reference?: string } | undefined)?.reference
    );
  }
  return a === b;
};

// FHIR primitive formats (from the R4 specification's regular expressions).
export const FHIR_PATTERNS = {
  date: /^(\d(\d(\d[1-9]|[1-9]0)|[1-9]00)|[1-9]000)(-(0[1-9]|1[0-2])(-(0[1-9]|[1-2]\d|3[0-1]))?)?$/,
  dateTime:
    /^(\d(\d(\d[1-9]|[1-9]0)|[1-9]00)|[1-9]000)(-(0[1-9]|1[0-2])(-(0[1-9]|[1-2]\d|3[0-1])(T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00)))?)?)?$/,
  time: /^([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?$/,
  code: /^[^\s]+(\s[^\s]+)*$/,
  id: /^[A-Za-z0-9\-.]{1,64}$/,
  uri: /^\S*$/,
} as const;
