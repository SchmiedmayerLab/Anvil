//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Structural validation: element names, cardinality and primitive formats,
 * following the FHIR R4 Questionnaire StructureDefinition.
 */
import {
  ANSWER_OPTION_VALUE_TYPES,
  ENABLE_WHEN_ANSWER_TYPES,
  ENABLE_WHEN_OPERATORS,
  INITIAL_VALUE_TYPES,
  PUBLICATION_STATUSES,
  QUESTIONNAIRE_ITEM_TYPES,
} from "../fhir/constants";
import { choiceKeys, FHIR_PATTERNS, isKnownSuffix } from "../fhir/values";
import { isObject } from "../json";
import type { Severity, ValidationIssue } from "./types";

type PrimitiveKind =
  | "string"
  | "markdown"
  | "boolean"
  | "integer"
  | "decimal"
  | "uri"
  | "canonical"
  | "code"
  | "id"
  | "date"
  | "dateTime"
  | "time";

type ComplexKind =
  | "Extension"
  | "Coding"
  | "Item"
  | "EnableWhen"
  | "AnswerOption"
  | "Initial"
  | "object";

interface ElementSpec {
  type: PrimitiveKind | ComplexKind;
  min?: 0 | 1;
  many?: boolean;
  /** Required code binding. */
  codes?: readonly string[];
}

interface ChoiceSpec {
  prefix: string;
  types: readonly string[];
  required: boolean;
}

interface ObjectSpec {
  elements: Record<string, ElementSpec>;
  choice?: ChoiceSpec;
}

const common: Record<string, ElementSpec> = {
  id: { type: "string" },
  extension: { type: "Extension", many: true },
};
const backbone: Record<string, ElementSpec> = {
  ...common,
  modifierExtension: { type: "Extension", many: true },
};

type SpecName =
  | "Questionnaire"
  | "Item"
  | "EnableWhen"
  | "AnswerOption"
  | "Initial"
  | "Coding";

const SPECS: Record<SpecName, ObjectSpec> = {
  Questionnaire: {
    elements: {
      resourceType: { type: "string", min: 1 },
      id: { type: "id" },
      meta: { type: "object" },
      implicitRules: { type: "uri" },
      language: { type: "code" },
      text: { type: "object" },
      contained: { type: "object", many: true },
      extension: { type: "Extension", many: true },
      modifierExtension: { type: "Extension", many: true },
      url: { type: "uri" },
      identifier: { type: "object", many: true },
      version: { type: "string" },
      name: { type: "string" },
      title: { type: "string" },
      derivedFrom: { type: "canonical", many: true },
      status: { type: "code", min: 1, codes: PUBLICATION_STATUSES },
      experimental: { type: "boolean" },
      subjectType: { type: "code", many: true },
      date: { type: "dateTime" },
      publisher: { type: "string" },
      contact: { type: "object", many: true },
      description: { type: "markdown" },
      useContext: { type: "object", many: true },
      jurisdiction: { type: "object", many: true },
      purpose: { type: "markdown" },
      copyright: { type: "markdown" },
      approvalDate: { type: "date" },
      lastReviewDate: { type: "date" },
      effectivePeriod: { type: "object" },
      code: { type: "Coding", many: true },
      item: { type: "Item", many: true },
    },
  },
  Item: {
    elements: {
      ...backbone,
      linkId: { type: "string", min: 1 },
      definition: { type: "uri" },
      code: { type: "Coding", many: true },
      prefix: { type: "string" },
      text: { type: "string" },
      type: { type: "code", min: 1, codes: QUESTIONNAIRE_ITEM_TYPES },
      enableWhen: { type: "EnableWhen", many: true },
      enableBehavior: { type: "code", codes: ["all", "any"] },
      required: { type: "boolean" },
      repeats: { type: "boolean" },
      readOnly: { type: "boolean" },
      maxLength: { type: "integer" },
      answerValueSet: { type: "canonical" },
      answerOption: { type: "AnswerOption", many: true },
      initial: { type: "Initial", many: true },
      item: { type: "Item", many: true },
    },
  },
  EnableWhen: {
    elements: {
      ...backbone,
      question: { type: "string", min: 1 },
      operator: { type: "code", min: 1, codes: ENABLE_WHEN_OPERATORS },
    },
    choice: {
      prefix: "answer",
      types: ENABLE_WHEN_ANSWER_TYPES,
      required: true,
    },
  },
  AnswerOption: {
    elements: { ...backbone, initialSelected: { type: "boolean" } },
    choice: {
      prefix: "value",
      types: ANSWER_OPTION_VALUE_TYPES,
      required: true,
    },
  },
  Initial: {
    elements: { ...backbone },
    choice: { prefix: "value", types: INITIAL_VALUE_TYPES, required: true },
  },
  Coding: {
    elements: {
      ...common,
      system: { type: "uri" },
      version: { type: "string" },
      code: { type: "code" },
      display: { type: "string" },
      userSelected: { type: "boolean" },
    },
  },
};

const CHOICE_TYPE_KIND: Record<string, PrimitiveKind | ComplexKind> = {
  Boolean: "boolean",
  Decimal: "decimal",
  Integer: "integer",
  Date: "date",
  DateTime: "dateTime",
  Time: "time",
  String: "string",
  Uri: "uri",
  Url: "uri",
  Canonical: "canonical",
  Code: "code",
  Id: "id",
  Markdown: "markdown",
  PositiveInt: "integer",
  UnsignedInt: "integer",
  Coding: "Coding",
};

/** Why a boolean, integer or decimal value is invalid, or undefined when it is fine. */
const checkNonString = (
  kind: "boolean" | "integer" | "decimal",
  value: unknown,
): string | undefined => {
  switch (kind) {
    case "boolean":
      return typeof value === "boolean" ? undefined : "must be true or false";
    case "integer":
      return typeof value === "number" && Number.isInteger(value) ?
          undefined
        : "must be an integer";
    case "decimal":
      return typeof value === "number" && Number.isFinite(value) ?
          undefined
        : "must be a number";
  }
};

/** Formats of string primitives, with the message for a value that does not match. */
const STRING_FORMATS: Partial<
  Record<PrimitiveKind, { pattern: RegExp; message: string }>
> = {
  id: {
    pattern: FHIR_PATTERNS.id,
    message: 'must be 1–64 characters of A–Z, a–z, 0–9, "-" and "."',
  },
  uri: { pattern: FHIR_PATTERNS.uri, message: "must be a URI (no whitespace)" },
  canonical: {
    pattern: FHIR_PATTERNS.uri,
    message: "must be a URI (no whitespace)",
  },
  date: {
    pattern: FHIR_PATTERNS.date,
    message: "must be a date (YYYY, YYYY-MM or YYYY-MM-DD)",
  },
  dateTime: {
    pattern: FHIR_PATTERNS.dateTime,
    message:
      "must be a dateTime (YYYY-MM-DD, or YYYY-MM-DDThh:mm:ss with a time zone)",
  },
  time: { pattern: FHIR_PATTERNS.time, message: "must be a time (hh:mm:ss)" },
};

/** Why a primitive value is invalid, or undefined when it is fine. */
const checkPrimitive = (
  kind: PrimitiveKind,
  value: unknown,
  codes?: readonly string[],
): string | undefined => {
  if (kind === "boolean" || kind === "integer" || kind === "decimal")
    return checkNonString(kind, value);
  if (typeof value !== "string") return "must be a string";
  if (value.trim() === "") return "must not be empty";
  if (kind === "code") {
    if (!FHIR_PATTERNS.code.test(value))
      return "must be a code (no leading, trailing or repeated whitespace)";
    if (codes && !codes.includes(value))
      return `must be one of: ${codes.join(", ")}`;
    return undefined;
  }
  const format = STRING_FORMATS[kind];
  return format && !format.pattern.test(value) ? format.message : undefined;
};

class StructureChecker {
  readonly issues: ValidationIssue[] = [];
  private itemPath: number[] | undefined;

  private add(severity: Severity, code: string, path: string, message: string) {
    this.issues.push({
      severity,
      code,
      path,
      message,
      ...(this.itemPath ? { itemPath: [...this.itemPath] } : {}),
    });
  }

  checkValue(
    kind: PrimitiveKind | ComplexKind,
    value: unknown,
    path: string,
    codes?: readonly string[],
  ) {
    switch (kind) {
      case "Extension": {
        this.checkExtension(value, path);
        return;
      }
      case "Item":
      case "EnableWhen":
      case "AnswerOption":
      case "Initial":
      case "Coding": {
        this.checkObject(kind, value, path);
        return;
      }
      case "object":
        if (!isObject(value))
          this.add(
            "error",
            "anvil.structure.type",
            path,
            `${path} must be an object`,
          );
        return;
      default: {
        const problem = checkPrimitive(kind, value, codes);
        if (problem)
          this.add(
            "error",
            "anvil.structure.value",
            path,
            `${path} ${problem}`,
          );
      }
    }
  }

  checkObject(specName: SpecName, value: unknown, path: string) {
    if (!isObject(value)) {
      this.add(
        "error",
        "anvil.structure.type",
        path,
        `${path} must be an object`,
      );
      return;
    }
    const spec = SPECS[specName];
    for (const [name, el] of Object.entries(spec.elements))
      this.checkElement(specName, value, name, el, path);
    const choiceTaken =
      spec.choice ? this.checkChoice(spec.choice, value, path) : [];
    this.checkUnknownElements(specName, value, choiceTaken, path);
  }

  /** One element of an object: required, single or a list, and the values' own checks. */
  private checkElement(
    specName: SpecName,
    value: Record<string, unknown>,
    name: string,
    el: ElementSpec,
    path: string,
  ) {
    const v = value[name];
    const p = `${path}.${name}`;
    if (v === undefined) {
      // An id or extension on `_linkId` or `_question` names no item.
      if (
        el.min === 1 &&
        (value[`_${name}`] === undefined ||
          name === "linkId" ||
          name === "question")
      ) {
        this.add("error", "anvil.structure.required", p, `${p} is required`);
      }
      return;
    }
    if (!el.many) {
      if (Array.isArray(v)) {
        this.add(
          "error",
          "anvil.structure.cardinality",
          p,
          `${p} must be a single value, not an array`,
        );
      } else {
        this.checkValue(el.type, v, p, el.codes);
      }
      return;
    }
    if (!Array.isArray(v)) {
      this.add(
        "error",
        "anvil.structure.cardinality",
        p,
        `${p} must be an array`,
      );
      return;
    }
    if (v.length === 0)
      this.add(
        "error",
        "anvil.structure.empty",
        p,
        `${p} must not be an empty array`,
      );
    for (const [i, entry] of (v as unknown[]).entries()) {
      if (specName === "Questionnaire" && name === "item") this.itemPath = [i];
      else if (specName === "Item" && name === "item")
        this.itemPath = [...(this.itemPath ?? []), i];
      this.checkValue(el.type, entry, `${p}[${i}]`, el.codes);
      if (name === "item") this.itemPath = this.itemPath?.slice(0, -1);
    }
    if (specName === "Questionnaire" && name === "item")
      this.itemPath = undefined;
  }

  /** The object's `prefix[x]` values: how many there are and their types. Returns their keys. */
  private checkChoice(
    choice: ChoiceSpec,
    value: Record<string, unknown>,
    path: string,
  ): string[] {
    const { prefix, types, required } = choice;
    const choiceTaken = choiceKeys(value, prefix);
    if (choiceTaken.length === 0 && required) {
      this.add(
        "error",
        "anvil.structure.required",
        `${path}.${prefix}[x]`,
        `${path} needs a ${prefix}[x] value`,
      );
    }
    if (choiceTaken.length > 1) {
      this.add(
        "error",
        "anvil.structure.cardinality",
        `${path}.${prefix}[x]`,
        `${path} has more than one ${prefix}[x] value (${choiceTaken.join(", ")})`,
      );
    }
    for (const key of choiceTaken) {
      const suffix = key.slice(prefix.length);
      if (!types.includes(suffix)) {
        this.add(
          "error",
          "anvil.structure.choice-type",
          `${path}.${key}`,
          `${path}.${key}: ${prefix}[x] cannot be ${suffix} here (allowed: ${types.join(", ")})`,
        );
        continue;
      }
      const kind = CHOICE_TYPE_KIND[suffix];
      if (kind) this.checkValue(kind, value[key], `${path}.${key}`);
      else if (!isObject(value[key])) {
        this.add(
          "error",
          "anvil.structure.type",
          `${path}.${key}`,
          `${path}.${key} must be an object`,
        );
      }
    }
    return choiceTaken;
  }

  /** Keys that are not elements of the object's FHIR type. */
  private checkUnknownElements(
    specName: SpecName,
    value: Record<string, unknown>,
    choiceTaken: readonly string[],
    path: string,
  ) {
    const { elements } = SPECS[specName];
    const typeName = specName === "Item" ? "Questionnaire.item" : specName;
    for (const key of Object.keys(value)) {
      if (key in elements || choiceTaken.includes(key)) continue;
      if (
        key.startsWith("_") &&
        (key.slice(1) in elements || choiceTaken.includes(key.slice(1)))
      )
        continue;
      if (specName === "Questionnaire" && key === "resourceType") continue;
      this.add(
        "warning",
        "anvil.structure.unknown-element",
        `${path}.${key}`,
        `${path}.${key} is not an element of FHIR R4 ${typeName}`,
      );
    }
  }

  checkExtension(value: unknown, path: string) {
    if (!isObject(value)) {
      this.add(
        "error",
        "anvil.structure.type",
        path,
        `${path} must be an object`,
      );
      return;
    }
    if (typeof value.url !== "string" || value.url.trim() === "") {
      this.add(
        "error",
        "anvil.extension.url",
        `${path}.url`,
        `${path} needs a url`,
      );
    }
    const values = choiceKeys(value, "value");
    const nested = value.extension;
    if (values.length > 1) {
      this.add(
        "error",
        "anvil.extension.value",
        path,
        `${path} has more than one value[x] (${values.join(", ")})`,
      );
    }
    if (values.length > 0 && nested !== undefined) {
      this.add(
        "error",
        "ext-1",
        path,
        `${path} must have either extensions or a value[x], not both`,
      );
    }
    if (values.length === 0 && nested === undefined) {
      this.add(
        "error",
        "ext-1",
        path,
        `${path} has neither a value[x] nor nested extensions`,
      );
    }
    for (const key of values) {
      const suffix = key.slice("value".length);
      if (!isKnownSuffix(suffix)) {
        this.add(
          "error",
          "anvil.extension.value",
          `${path}.${key}`,
          `${path}.${key} is not a FHIR data type`,
        );
        continue;
      }
      const kind = CHOICE_TYPE_KIND[suffix];
      if (kind) this.checkValue(kind, value[key], `${path}.${key}`);
    }
    if (nested !== undefined) {
      if (!Array.isArray(nested)) {
        this.add(
          "error",
          "anvil.structure.cardinality",
          `${path}.extension`,
          `${path}.extension must be an array`,
        );
      } else {
        nested.forEach((ext, i) =>
          this.checkExtension(ext, `${path}.extension[${i}]`),
        );
      }
    }
  }
}

/** Check element names, cardinalities and primitive formats. */
export const checkStructure = (questionnaire: unknown): ValidationIssue[] => {
  const checker = new StructureChecker();
  checker.checkObject("Questionnaire", questionnaire, "Questionnaire");
  return checker.issues;
};
