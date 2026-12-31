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
import {
  hasCodedQuantityUnit,
  hasPartialQuantityUnit,
  sameText,
  valuesEqual,
} from "../fhir/values";
import {
  composeCodings,
  isLocalReference,
  resolveValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
} from "../fhir/valueSets";
import { isObject, objectsOf } from "../json";
import { type PreviewAnswer } from "../plugins/types";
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

/**
 * Common UCUM units, suggested while typing a unit code. `label` describes a unit in the
 * suggestion list; a unit Coding displays its code, the one display UCUM publishes, so
 * `mm[Hg]` displays as `mm[Hg]`, not `mmHg`.
 */
export const COMMON_UCUM_UNITS: ReadonlyArray<{
  code: string;
  label: string;
}> = [
  { code: "kg", label: "kilogram" },
  { code: "g", label: "gram" },
  { code: "[lb_av]", label: "pound" },
  { code: "cm", label: "centimeter" },
  { code: "m", label: "meter" },
  { code: "[in_i]", label: "inch" },
  { code: "[ft_i]", label: "foot" },
  { code: "Cel", label: "degree Celsius" },
  { code: "[degF]", label: "degree Fahrenheit" },
  { code: "mm[Hg]", label: "millimeter of mercury" },
  { code: "/min", label: "per minute" },
  { code: "%", label: "percent" },
  { code: "L", label: "liter" },
  { code: "mL", label: "milliliter" },
  { code: "mg", label: "milligram" },
  { code: "mg/dL", label: "milligram per deciliter" },
  { code: "mmol/L", label: "millimole per liter" },
  { code: "kcal", label: "kilocalorie" },
  { code: "min", label: "minute" },
  { code: "h", label: "hour" },
  { code: "d", label: "day" },
  { code: "wk", label: "week" },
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
export const extensionIndex = (
  element: { extension?: unknown },
  url: string,
): number =>
  extensionEntries(element).findIndex(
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

const unitSystemOf = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value !== "" ? value : undefined;

/**
 * The value set a question takes its units from. As in Grove, only a reference to a contained
 * value set by its id, such as `#units`, counts.
 */
const unitValueSet = (item: ItemData, root?: { contained?: unknown }) => {
  const reference: unknown = getExtension(
    item,
    UNIT_VALUE_SET_URL,
  )?.valueCanonical;
  return root && isLocalReference(reference) ?
      resolveValueSet(root, reference)
    : undefined;
};

/**
 * A quantity question's units as Grove reads them: its unitOption codings and the
 * `compose.include` concepts of its contained unitValueSet, each with its display or else its
 * code, and the question's own unit from questionnaire-unit or from its only unit option.
 * As in Grove, value set excludes and expansions do not count.
 */
const questionUnits = (item: ItemData, root?: { contained?: unknown }) => {
  const valueSet = unitValueSet(item, root);
  const options = [
    ...unitOptions(item).flatMap(({ ext }) => {
      const coding = unitCoding(ext);
      // An empty system or code counts as absent.
      return typeof coding?.code === "string" && coding.code !== "" ?
          [
            {
              code: coding.code,
              system: unitSystemOf(coding.system),
              display: textOf(coding.display) ?? coding.code,
            },
          ]
        : [];
    }),
    ...objectsOf<ValueSetInclude>(valueSet?.compose?.include).flatMap(
      (include) =>
        objectsOf<ValueSetConcept>(include.concept).flatMap((concept) =>
          typeof concept.code === "string" && concept.code !== "" ?
            [
              {
                code: concept.code,
                system: unitSystemOf(include.system),
                display: textOf(concept.display) ?? concept.code,
              },
            ]
          : [],
        ),
    ),
  ];
  const extension = getExtension(item, UNIT_URL);
  const fixed = extension && unitCoding(extension);
  const only =
    item.type === "quantity" && options.length === 1 ? options[0] : undefined;
  const fixedCode = textOf(fixed?.code);
  return {
    options,
    system: unitSystemOf(fixed?.system) ?? only?.system,
    code: fixedCode ?? only?.code,
    text:
      textOf(fixed?.display) ??
      textOf(fixedCode) ??
      only?.display ??
      options[0]?.display,
  };
};

/**
 * The unit Grove records for an answer in the unit with `code`, or in the question's own unit
 * without one: the system of the first unit option with that code or else the question's own
 * system, and that option's display, the question's unit text, or the code as unit text. A code
 * counts only together with a system, and a system without a code matches no unit.
 */
export const answerQuantityUnit = (
  item: ItemData,
  chosen: string | undefined,
  root?: { contained?: unknown },
): Pick<Quantity, "system" | "code" | "unit"> => {
  // An empty code counts as none.
  const code = textOf(chosen);
  const units = questionUnits(item, root);
  const option =
    code === undefined ? undefined : (
      units.options.find((candidate) => sameText(candidate.code, code))
    );
  const system = option ? (option.system ?? units.system) : units.system;
  const recorded = code ?? units.code;
  const unit = option?.display ?? units.text ?? recorded;
  // The code stays with the answer to identify the chosen option; without a system it does
  // not count as a coded unit, as in Grove.
  return {
    ...(unit !== undefined && { unit }),
    ...(system !== undefined && { system }),
    ...(recorded !== undefined && { code: recorded }),
  };
};

/**
 * A Quantity answer of a quantity question with the unit Grove records for it. A question that
 * declares no unit leaves the answer as the response states it.
 */
export const recordedQuantityAnswer = (
  item: ItemData,
  answer: PreviewAnswer,
  root?: { contained?: unknown },
): PreviewAnswer => {
  if (
    item.type !== "quantity" ||
    answer.type !== "Quantity" ||
    !isObject(answer.value)
  )
    return answer;
  if (!hasUnits(item)) return answer;
  const { code } = answer.value;
  const value = { ...answer.value };
  delete value.system;
  delete value.code;
  delete value.unit;
  return {
    type: "Quantity",
    value: {
      ...value,
      ...answerQuantityUnit(
        item,
        typeof code === "string" ? code : undefined,
        root,
      ),
    },
  };
};

/** Whether a quantity question offers a unit with both a system and a code. */
const hasCodedUnits = (item: ItemData, root?: { contained?: unknown }) => {
  const units = questionUnits(item, root);
  return (
    units.options.some(({ system }) => system !== undefined) ||
    (units.system !== undefined && units.code !== undefined)
  );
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
  const set = unitValueSet(item, document?.root);
  // As in Grove, excludes and other rules do not count, and an expansion offers no units.
  return set ? composeCodings(set) : [];
};

/**
 * The choice an answer's unit uses, as Grove records a chosen unit: the first choice whose
 * recorded unit is the answer's. A starting answer records no chosen unit when the question
 * offers several, and Grove then shows the first. Otherwise -1.
 */
export const answerUnitIndex = (
  choices: readonly Coding[],
  item: ItemData,
  value: unknown,
  root?: { contained?: unknown },
): number => {
  if (!isObject(value)) return -1;
  const open = answerQuantityUnit(item, undefined, root);
  if (
    choices.length > 1 &&
    [open, value].every(
      (unit) => unit.system === undefined && unit.code === undefined,
    ) &&
    open.unit === value.unit
  )
    return 0;
  return choices.findIndex((choice) => {
    const unit = answerQuantityUnit(item, choice.code, root);
    return (
      unit.system === value.system &&
      unit.code === value.code &&
      (unit.system !== undefined || unit.unit === value.unit)
    );
  });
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
    const key = JSON.stringify([c.system, c.code]);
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
      (
        item.type === "quantity" &&
        item.linkId &&
        hasCodedUnits(item, ctx.questionnaire)
      ) ?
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
        if (!isObject(bound)) return [];
        const issue = (message: string) => [
          itemIssue(
            v,
            "warning",
            "std.unit.condition",
            message,
            `enableWhen[${i}].answerQuantity`,
          ),
        ];
        // The core rules report a comparator and a code without a system.
        if (
          bound.comparator !== undefined ||
          (textOf(bound.code) !== undefined &&
            textOf(bound.system) === undefined)
        )
          return [];
        if (hasPartialQuantityUnit(bound))
          return issue(
            "The quantity needs both a unit system and a code, or neither, so it equals no answer",
          );
        if (!source || hasCodedQuantityUnit(bound)) return [];
        return [
          itemIssue(
            v,
            "warning",
            "std.unit.condition",
            `"${String(question)}" offers coded units, so the quantity needs a unit system and code to match or order its answers`,
            `enableWhen[${i}].answerQuantity`,
          ),
        ];
      },
    ),
  );
};

/**
 * A unit value set that offers other units in Grove than its reference or content suggest: one
 * named by its canonical URL offers none, and one with an expansion offers its composed concepts.
 */
const unitValueSetIssues = (
  v: ItemVisit,
  root: { contained?: unknown },
  at: number,
): ValidationIssue[] => {
  const reference: unknown = getExtension(
    v.item,
    UNIT_VALUE_SET_URL,
  )?.valueCanonical;
  const valueSet = resolveValueSet(root, reference);
  if (at < 0 || !valueSet) return [];
  const issue = (code: string, message: string) => [
    itemIssue(v, "warning", code, message, `extension[${at}]`),
  ];
  if (!isLocalReference(reference)) {
    const id = textOf(valueSet.id);
    const example = id === undefined ? "" : `, such as "#${id}"`;
    return issue(
      "std.unit.reference",
      `Grove offers units only from a value set named by its id${example}, so this question offers none`,
    );
  }
  return (
      isObject(valueSet.expansion) &&
        objectsOf(valueSet.expansion.contains).length > 0
    ) ?
      issue(
        "std.unit.expansion",
        "Grove offers the compose.include concepts of a unit value set as units, not its expansion, whose displays the translation view lists; remove the expansion to translate the units participants see",
      )
    : [];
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
    issues.push(...unitValueSetIssues(v, ctx.questionnaire, vsAt));
    const units = unitChoices(item, { root: ctx.questionnaire, items: [] });
    if (units.length > 0) issues.push(...initialUnitIssues(v, units));
  }
  return issues;
};
