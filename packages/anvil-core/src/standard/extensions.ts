//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { type ItemData } from "../document/model";
import {
  getExtension,
  getExtensions,
  getExtensionValue,
} from "../fhir/extensions";
import {
  type CodeableConcept,
  type Extension,
  type QuestionnaireItemType,
} from "../fhir/types";
import { choiceKeys } from "../fhir/values";
import { ITEM_CONTROL_SYSTEM } from "../plugins/registry";
import { type ItemControlDefinition } from "../plugins/types";
import { answerOutcome } from "../preview/comparison";
import { withArticle } from "../text";
import {
  itemIssue,
  type ValidationContext,
  type ValidationIssue,
} from "../validation/types";
import { UNIT_OPTION_URL, UNIT_URL, UNIT_VALUE_SET_URL } from "./units";

const SD = "http://hl7.org/fhir/StructureDefinition";

export const STANDARD_EXTENSIONS = {
  itemControl: `${SD}/questionnaire-itemControl`,
  hidden: `${SD}/questionnaire-hidden`,
  usageMode: `${SD}/questionnaire-usageMode`,
  entryFormat: `${SD}/entryFormat`,
  minValue: `${SD}/minValue`,
  maxValue: `${SD}/maxValue`,
  minLength: `${SD}/minLength`,
  maxDecimalPlaces: `${SD}/maxDecimalPlaces`,
  regex: `${SD}/regex`,
  sliderStepValue: `${SD}/questionnaire-sliderStepValue`,
  unit: UNIT_URL,
  unitOption: UNIT_OPTION_URL,
  unitValueSet: UNIT_VALUE_SET_URL,
  choiceOrientation: `${SD}/questionnaire-choiceOrientation`,
  optionExclusive: `${SD}/questionnaire-optionExclusive`,
  itemWeight: `${SD}/itemWeight`,
  supportLink: `${SD}/questionnaire-supportLink`,
} as const;

/** Whether an item is kept out of capture, by `questionnaire-hidden` or a display-only `usageMode`. */
export const isHiddenDuringCapture = (item: {
  extension?: Extension[];
}): boolean =>
  getExtensions(item, STANDARD_EXTENSIONS.hidden).some(
    ({ valueBoolean }) => valueBoolean === true,
  ) ||
  getExtensions(item, STANDARD_EXTENSIONS.usageMode).some(
    ({ valueCode }) =>
      valueCode === "display" || valueCode === "display-non-empty",
  );

const CHOICE: QuestionnaireItemType[] = ["choice", "open-choice"];
const NUMERIC: QuestionnaireItemType[] = ["integer", "decimal"];

/** The codes of http://hl7.org/fhir/questionnaire-item-control (R4). */
export const STANDARD_ITEM_CONTROLS: ItemControlDefinition[] = [
  {
    code: "list",
    display: "List",
    appliesTo: ["group"],
    description: "Items in a list",
  },
  { code: "table", display: "Vertical answer table", appliesTo: ["group"] },
  { code: "htable", display: "Horizontal answer table", appliesTo: ["group"] },
  { code: "gtable", display: "Group table", appliesTo: ["group"] },
  { code: "atable", display: "Answer table", appliesTo: ["group"] },
  { code: "header", display: "Header", appliesTo: ["group"] },
  { code: "footer", display: "Footer", appliesTo: ["group"] },
  { code: "inline", display: "In-line", appliesTo: ["display"] },
  { code: "prompt", display: "Prompt", appliesTo: ["display"] },
  { code: "unit", display: "Unit", appliesTo: ["display"] },
  { code: "lower", display: "Lower-bound", appliesTo: ["display"] },
  { code: "upper", display: "Upper-bound", appliesTo: ["display"] },
  { code: "flyover", display: "Fly-over", appliesTo: ["display"] },
  { code: "help", display: "Help-Button", appliesTo: ["display"] },
  { code: "legal", display: "Legal-Button", appliesTo: ["display"] },
  { code: "autocomplete", display: "Auto-complete", appliesTo: CHOICE },
  { code: "drop-down", display: "Drop down", appliesTo: CHOICE },
  { code: "check-box", display: "Check-box", appliesTo: CHOICE },
  { code: "lookup", display: "Lookup", appliesTo: CHOICE },
  { code: "radio-button", display: "Radio Button", appliesTo: CHOICE },
  { code: "slider", display: "Slider", appliesTo: NUMERIC },
  { code: "spinner", display: "Spinner", appliesTo: NUMERIC },
  {
    code: "text-box",
    display: "Text Box",
    appliesTo: ["string", "text", "open-choice"],
  },
];

/** The item control coding on an item, if any. */
export const getItemControl = (
  item: ItemData,
): { system?: string; code?: string } | undefined =>
  getExtensionValue<CodeableConcept>(
    item,
    STANDARD_EXTENSIONS.itemControl,
    "CodeableConcept",
  )?.coding?.[0];

/** True when the item's control is `code` (from `system`, by default the FHIR item-control system). */
export const hasItemControl = (
  item: ItemData,
  code: string,
  system = ITEM_CONTROL_SYSTEM,
): boolean => {
  const c = getItemControl(item);
  return c?.code === code && (c.system ?? ITEM_CONTROL_SYSTEM) === system;
};

/** The value type of minValue and maxValue for each item type that has limits. */
export const LIMIT_VALUE_TYPES: Partial<Record<QuestionnaireItemType, string>> =
  {
    integer: "Integer",
    decimal: "Decimal",
    date: "Date",
    dateTime: "DateTime",
    time: "Time",
    quantity: "Quantity",
  };

/** min/max must use the item's own value type and min must not exceed max. */
const validateLimits = (
  item: ItemData,
): Array<{ code: string; message: string; url: string }> => {
  const out: Array<{ code: string; message: string; url: string }> = [];
  const expected = LIMIT_VALUE_TYPES[item.type];
  const values: Record<string, unknown> = {};
  for (const url of [
    STANDARD_EXTENSIONS.minValue,
    STANDARD_EXTENSIONS.maxValue,
  ]) {
    const ext = getExtension(item, url);
    if (!ext) continue;
    const key = choiceKeys(ext, "value")[0];
    const label = url === STANDARD_EXTENSIONS.minValue ? "Minimum" : "Maximum";
    if (!expected)
      out.push({
        code: "std.limit.type",
        url,
        message: `${label} value does not apply to ${item.type} items`,
      });
    else if (key && key !== `value${expected}`) {
      out.push({
        code: "std.limit.type",
        url,
        message: `${label} value must be value${expected} for ${withArticle(item.type)} item, not ${key}`,
      });
    } else if (key) values[url] = ext[key];
  }
  const min = values[STANDARD_EXTENSIONS.minValue];
  const max = values[STANDARD_EXTENSIONS.maxValue];
  const num = (v: unknown) =>
    typeof v === "object" && v !== null ? (v as { value?: number }).value : v;
  const a = num(min);
  const b = num(max);
  const isReversed =
    expected === "DateTime" ?
      // Date-times compare as instants, since each states its own offset.
      min !== undefined &&
      max !== undefined &&
      answerOutcome(">", { type: expected, value: max }, [
        { type: expected, value: min },
      ]) === true
    : a !== undefined &&
      b !== undefined &&
      typeof a === typeof b &&
      (a as number | string) > (b as number | string);
  if (isReversed) {
    out.push({
      code: "std.limit.order",
      url: STANDARD_EXTENSIONS.minValue,
      message: "Minimum value is greater than the maximum value",
    });
  }
  return out;
};

export const validateStandardExtensions = (
  ctx: ValidationContext,
): ValidationIssue[] => {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    const item = v.item;
    const extIndex = (url: string) =>
      item.extension?.findIndex((extension) => extension.url === url) ?? -1;
    for (const problem of validateLimits(item)) {
      issues.push(
        itemIssue(
          v,
          "error",
          problem.code,
          problem.message,
          `extension[${extIndex(problem.url)}]`,
        ),
      );
    }
    const control = getItemControl(item);
    if (
      control?.code &&
      (control.system ?? ITEM_CONTROL_SYSTEM) === ITEM_CONTROL_SYSTEM
    ) {
      const def = STANDARD_ITEM_CONTROLS.find((c) => c.code === control.code);
      const at = `extension[${extIndex(STANDARD_EXTENSIONS.itemControl)}]`;
      if (!def) {
        issues.push(
          itemIssue(
            v,
            "warning",
            "std.itemControl.unknown",
            `"${control.code}" is not a FHIR item-control code`,
            at,
          ),
        );
      } else if (
        Array.isArray(def.appliesTo) &&
        !def.appliesTo.includes(item.type)
      ) {
        issues.push(
          itemIssue(
            v,
            "warning",
            "std.itemControl.type",
            `The "${def.display}" control is not meant for ${item.type} items`,
            at,
          ),
        );
      }
    }
    const step = getExtensionValue<number>(
      item,
      STANDARD_EXTENSIONS.sliderStepValue,
      "Integer",
    );
    if (typeof step === "number" && step <= 0) {
      issues.push(
        itemIssue(
          v,
          "error",
          "std.slider.step",
          "Slider step must be greater than 0",
          `extension[${extIndex(STANDARD_EXTENSIONS.sliderStepValue)}]`,
        ),
      );
    }
  }
  return issues;
};
