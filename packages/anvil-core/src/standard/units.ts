//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { type EditorDocument, type ItemData } from "../document/model";
import { getExtension, getExtensions } from "../fhir/extensions";
import { type Coding, type Extension, type Quantity } from "../fhir/types";
import { hasCodedQuantityUnit, valuesEqual } from "../fhir/values";
import {
  resolveValueSet,
  type ValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
  valueSetCodings,
} from "../fhir/valueSets";
import { isObject, objectsOf } from "../json";
import {
  itemIssue,
  type ItemVisit,
  type ValidationContext,
  type ValidationIssue,
} from "../validation/types";

const SD = "http://hl7.org/fhir/StructureDefinition";
export const UNIT_URL = `${SD}/questionnaire-unit`;
export const UNIT_OPTION_URL = `${SD}/questionnaire-unitOption`;
export const UNIT_VALUE_SET_URL = `${SD}/questionnaire-unitValueSet`;
export const UCUM_SYSTEM = "http://unitsofmeasure.org";

/** Common UCUM units, suggested while typing a unit code. */
export const COMMON_UCUM_UNITS: ReadonlyArray<{
  code: string;
  display: string;
}> = [
  { code: "kg", display: "kg" },
  { code: "g", display: "g" },
  { code: "[lb_av]", display: "lb" },
  { code: "cm", display: "cm" },
  { code: "m", display: "m" },
  { code: "[in_i]", display: "in" },
  { code: "[ft_i]", display: "ft" },
  { code: "Cel", display: "°C" },
  { code: "[degF]", display: "°F" },
  { code: "mm[Hg]", display: "mmHg" },
  { code: "/min", display: "per minute" },
  { code: "%", display: "%" },
  { code: "L", display: "L" },
  { code: "mL", display: "mL" },
  { code: "mg", display: "mg" },
  { code: "mg/dL", display: "mg/dL" },
  { code: "mmol/L", display: "mmol/L" },
  { code: "kcal", display: "kcal" },
  { code: "min", display: "minutes" },
  { code: "h", display: "hours" },
  { code: "d", display: "days" },
  { code: "wk", display: "weeks" },
];

/** The entries of an item's extension list; an imported list may hold anything. */
const extensionEntries = (item: { extension?: unknown }): unknown[] =>
  Array.isArray(item.extension) ? item.extension : [];

/** The unitOption extensions of an item with their positions in the extension list. */
export const unitOptions = <T extends Extension>(item: {
  extension?: T[];
}): Array<{ index: number; ext: T }> =>
  extensionEntries(item).flatMap((ext, index) =>
    isObject<T>(ext) && ext.url === UNIT_OPTION_URL ? [{ index, ext }] : [],
  );

/** Positions of the unitOption extensions in the item's extension list. */
export const unitOptionIndices = (item: ItemData): number[] =>
  unitOptions(item).map(({ index }) => index);

/** Position of the first extension with `url`, or -1. */
export const extensionIndex = (item: ItemData, url: string): number =>
  extensionEntries(item).findIndex(
    (ext) => isObject<Extension>(ext) && ext.url === url,
  );

/** The Coding of a unitOption extension, when it is one. */
export const unitCoding = (ext: Extension): Coding | undefined => {
  const coding: unknown = ext.valueCoding;
  return isObject<Coding>(coding) ? coding : undefined;
};

export const hasUnits = (item: ItemData): boolean =>
  getExtension(item, UNIT_URL) !== undefined ||
  unitOptionIndices(item).length > 0 ||
  getExtension(item, UNIT_VALUE_SET_URL) !== undefined;

const validUnitCoding = (coding: Coding | undefined): coding is Coding =>
  typeof coding?.code === "string" &&
  coding.code.length > 0 &&
  (coding.system === undefined ||
    (typeof coding.system === "string" && coding.system.length > 0));

const explicitUnitClauses = (clauses: unknown): clauses is ValueSetInclude[] =>
  Array.isArray(clauses) &&
  clauses.every(
    (clause: unknown) =>
      isObject<ValueSetInclude>(clause) &&
      typeof clause.system === "string" &&
      clause.system.length > 0 &&
      clause.version === undefined &&
      (clause.filter === undefined ||
        (Array.isArray(clause.filter) && clause.filter.length === 0)) &&
      (clause.valueSet === undefined ||
        (Array.isArray(clause.valueSet) && clause.valueSet.length === 0)) &&
      Array.isArray(clause.concept) &&
      clause.concept.length > 0 &&
      clause.concept.every(
        (concept) =>
          isObject(concept) &&
          typeof concept.code === "string" &&
          concept.code.length > 0,
      ),
  );

const containedUnitChoices = (valueSet: ValueSet): Coding[] => {
  if (valueSet.compose === undefined) {
    const expansion = valueSet.expansion;
    if (!isObject(expansion)) return [];
    const { contains, offset, total } = expansion;
    if (
      !Array.isArray(contains) ||
      (offset !== undefined && offset !== 0) ||
      (total !== undefined && total !== contains.length) ||
      !contains.every(
        (entry) =>
          isObject(entry) &&
          entry.system &&
          validUnitCoding(entry) &&
          entry.abstract !== true &&
          entry.inactive !== true &&
          entry.contains === undefined,
      )
    )
      return [];
    return valueSetCodings(valueSet);
  }
  if (!isObject(valueSet.compose)) return [];
  const { include, exclude = [] } = valueSet.compose;
  if (
    !explicitUnitClauses(include) ||
    !include.length ||
    !explicitUnitClauses(exclude)
  )
    return [];
  return valueSetCodings(valueSet).filter(
    (choice) =>
      !exclude.some(
        (clause) =>
          clause.system === choice.system &&
          clause.concept?.some((concept) => concept.code === choice.code),
      ),
  );
};

const unitSystemOf = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/**
 * The unit system Grove gives a unit code of a question, for a condition's code without a system
 * and for a chosen answer unit: the system of the first unitOption or contained unitValueSet
 * concept with that code, or else the question's own system, from questionnaire-unit or from its
 * only unit option. As in Grove, value set excludes and expansions do not count.
 */
export const questionUnitSystem = (
  item: ItemData,
  code: string,
  root?: { contained?: unknown },
): string | undefined => {
  const valueSet =
    root &&
    resolveValueSet(
      root,
      getExtension(item, UNIT_VALUE_SET_URL)?.valueCanonical,
    );
  const options = [
    ...unitOptions(item).flatMap(({ ext }) => {
      const coding = unitCoding(ext);
      return typeof coding?.code === "string" ?
          [{ code: coding.code, system: unitSystemOf(coding.system) }]
        : [];
    }),
    ...objectsOf<ValueSetInclude>(valueSet?.compose?.include).flatMap(
      (include) =>
        objectsOf<ValueSetConcept>(include.concept).flatMap((concept) =>
          typeof concept.code === "string" ?
            [{ code: concept.code, system: unitSystemOf(include.system) }]
          : [],
        ),
    ),
  ];
  const fixed = getExtension(item, UNIT_URL);
  const only =
    item.type === "quantity" && options.length === 1 ? options[0] : undefined;
  const own = unitSystemOf(fixed && unitCoding(fixed)?.system) ?? only?.system;
  return options.find((option) => option.code === code)?.system ?? own;
};

/** A condition's Quantity with the system Grove fills in for a unit code without one. */
export const conditionQuantity = (
  bound: Record<string, unknown>,
  item: ItemData,
  root?: { contained?: unknown },
): Record<string, unknown> => {
  if (unitSystemOf(bound.system) || typeof bound.code !== "string")
    return bound;
  const system = questionUnitSystem(item, bound.code, root);
  return system === undefined ? bound : { ...bound, system };
};

/** Resolve a single unit declaration. Unsupported or conflicting declarations have no choices. */
export const unitChoices = (
  item: ItemData,
  document?: EditorDocument,
): Coding[] => {
  const fixed = getExtensions(item, UNIT_URL);
  const inline = unitOptions(item);
  const sets = getExtensions(item, UNIT_VALUE_SET_URL);
  if (fixed.length + sets.length + Number(inline.length > 0) !== 1) return [];
  if (fixed[0]) {
    const coding = unitCoding(fixed[0]);
    return validUnitCoding(coding) ? [coding] : [];
  }
  if (inline.length)
    return inline.map(({ ext }) => unitCoding(ext)).filter(validUnitCoding);
  const set =
    document && resolveValueSet(document.root, sets[0]?.valueCanonical);
  return set ? containedUnitChoices(set) : [];
};

/**
 * The choice an answer's unit uses, as Grove records a chosen unit: the first choice with the
 * answer's code, when the answer has the system the question gives that code. Otherwise -1.
 */
export const answerUnitIndex = (
  choices: readonly Coding[],
  item: ItemData,
  value: unknown,
  root?: { contained?: unknown },
): number => {
  if (!isObject(value) || typeof value.code !== "string") return -1;
  const { code } = value;
  const index = choices.findIndex((choice) => choice.code === code);
  const system = questionUnitSystem(item, code, root) ?? choices[index]?.system;
  return index >= 0 && value.system === system ? index : -1;
};

/** A declared unit must match the same Coding used by the control. */
export const unitChoiceIndex = (
  choices: readonly Coding[],
  value: unknown,
): number =>
  choices.findIndex((choice) => valuesEqual("Coding", choice, value));

export const unitLabel = (c: Coding): string => {
  if (c.display) return c.display;
  return c.code ?? "";
};

/** The system every unit shares, null when they differ, UCUM when there are none. */
export const sharedSystem = (
  units: readonly Coding[],
): string | undefined | null => {
  const systems = new Set(units.map((u) => u.system));
  if (systems.size > 1) return null;
  if (systems.size === 1) return [...systems][0];
  return UCUM_SYSTEM;
};

/** Unit options without a code, and units listed twice. */
const unitOptionIssues = (v: ItemVisit): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const { index: n, ext } of unitOptions(v.item)) {
    const c = unitCoding(ext);
    if (!c?.code) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "std.unitOption.code",
          "Unit has no code",
          `extension[${n}]`,
        ),
      );
      continue;
    }
    const key = `${c.system ?? ""}|${c.code}`;
    if (seen.has(key))
      issues.push(
        itemIssue(
          v,
          "warning",
          "std.unitOption.duplicate",
          `Unit "${c.code}" is listed twice`,
          `extension[${n}]`,
        ),
      );
    seen.add(key);
  }
  return issues;
};

/** Initial values whose unit is not one of `units`. */
const initialUnitIssues = (
  v: ItemVisit,
  units: readonly Coding[],
): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  const initial: unknown[] =
    Array.isArray(v.item.initial) ? v.item.initial : [];
  for (const [i, init] of initial.entries()) {
    const q: unknown = isObject(init) ? init.valueQuantity : undefined;
    if (!isObject<Quantity>(q) || (!q.code && !q.unit)) continue;
    const known = units.some((u) =>
      q.code ?
        u.code === q.code && (!q.system || !u.system || q.system === u.system)
      : unitLabel(u) === q.unit,
    );
    if (!known)
      issues.push(
        itemIssue(
          v,
          "warning",
          "std.unit.initial",
          "The initial value uses a unit that is not one of the units",
          `initial[${i}]`,
        ),
      );
  }
  return issues;
};

/** Conditions that compare a question with declared units against a Quantity without a coded unit. */
const conditionUnitIssues = (ctx: ValidationContext): ValidationIssue[] => {
  const declared = new Set(
    ctx.items.flatMap(({ item }) =>
      item.type === "quantity" && hasUnits(item) && item.linkId ?
        [item.linkId]
      : [],
    ),
  );
  return ctx.items.flatMap((v) =>
    (Array.isArray(v.item.enableWhen) ? v.item.enableWhen : []).flatMap(
      (condition: unknown, i: number) => {
        if (!isObject(condition)) return [];
        const { question, answerQuantity: bound } = condition;
        const source =
          typeof question === "string" && declared.has(question) ?
            ctx.itemsByLinkId.get(question)?.[0]?.item
          : undefined;
        if (
          !isObject(bound) ||
          !source ||
          hasCodedQuantityUnit(
            conditionQuantity(bound, source, ctx.questionnaire),
          )
        )
          return [];
        return [
          itemIssue(
            v,
            "warning",
            "std.unit.condition",
            `"${String(question)}" offers coded units, so the quantity needs a unit system and code, or a code from its unit options, to match or order its answers`,
            `enableWhen[${i}].answerQuantity`,
          ),
        ];
      },
    ),
  );
};

export const validateUnits = (ctx: ValidationContext): ValidationIssue[] => {
  const issues: ValidationIssue[] = conditionUnitIssues(ctx);
  for (const v of ctx.items) {
    const item = v.item;
    const indices = unitOptionIndices(item);
    const vsAt = extensionIndex(item, UNIT_VALUE_SET_URL);
    if (indices.length === 0 && vsAt < 0) continue;
    const first = `extension[${indices[0] ?? vsAt}]`;
    if (item.type !== "quantity") {
      issues.push(
        itemIssue(
          v,
          "warning",
          "std.unit.type",
          `Units only apply to quantity questions, not ${item.type}`,
          first,
        ),
      );
      continue;
    }
    if (indices.length > 0 && vsAt >= 0) {
      issues.push(
        itemIssue(
          v,
          "warning",
          "std.unit.both",
          "Use either a list of units or a unit value set, not both",
          `extension[${vsAt}]`,
        ),
      );
    }
    issues.push(...unitOptionIssues(v));
    const units = unitChoices(item, { root: ctx.questionnaire, items: [] });
    if (units.length > 0) issues.push(...initialUnitIssues(v, units));
  }
  return issues;
};
