//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Common extensions from the FHIR R4 core specification and SDC: item
 * controls, value limits, hidden items, slider steps, units and so on.
 *
 * Built only from the public plugin API, so it doubles as an example of a
 * plugin. It is part of the default plugin set; leave it out with
 * `<AnvilEditor includeDefaultPlugins={false} plugins={[corePlugin, …]} />`.
 */
import {
  getExtension,
  getExtensionValue,
  getItemControl,
  hasItemControl,
  isHiddenDuringCapture,
  issueIsAt,
  ITEM_CONTROL_SYSTEM,
  type ItemData,
  LIMIT_VALUE_TYPES,
  type QuestionnaireItemType,
  setExtensionValue,
  STANDARD_EXTENSIONS,
  STANDARD_ITEM_CONTROLS,
  validateStandardExtensions,
  validateUnits,
} from "@schmiedmayerlab/anvil-core";
import { Slider } from "@schmiedmayerlab/grove-design-system/components/Slider";
import { Info, SlidersHorizontal, SquareChevronDown } from "lucide-react";
import { use, useId } from "react";
import { ChoiceControl, PreviewLabelContext } from "../../preview/controls";
import { controlDirection, previewText } from "../../preview/language";
import { useItemIssues } from "../../store/context";
import { Field, Select } from "../../ui/controls";
import { extensionField } from "../fields";
import {
  definePlugin,
  type ItemFieldProps,
  type PreviewItemProps,
} from "../types";
import { unitFields } from "./units";

const SD = "http://hl7.org/fhir/StructureDefinition";
const CHOICE: QuestionnaireItemType[] = ["choice", "open-choice"];
const NUMERIC: QuestionnaireItemType[] = ["integer", "decimal"];

/**
 * The item type with "a" or "an" in front. Core has the same helper for its messages;
 * it stays internal there, since an English article helper is not part of Core's API.
 */
const withArticle = (type: string): string =>
  `${/^[aeio]/i.test(type) ? "an" : "a"} ${type}`;

const controlKey = (
  system: string | undefined,
  code: string | undefined,
): string => `${system ?? ITEM_CONTROL_SYSTEM}|${code ?? ""}`;

/** Picker for the questionnaire-itemControl extension, offering every registered control that fits the item. */
const ItemControlField = ({ item, uid, update, registry }: ItemFieldProps) => {
  const id = useId();
  const controls = registry.itemControlsFor(item);
  const current = getItemControl(item);
  const currentKey =
    current ? controlKey(current.system, current.code) : undefined;
  const ext = getExtension(item, STANDARD_EXTENSIONS.itemControl);
  const index = ext ? (item.extension?.indexOf(ext) ?? -1) : -1;
  const issues = useItemIssues(uid).filter(
    (i) =>
      i.code.startsWith("std.itemControl") ||
      (index >= 0 && issueIsAt(i, `extension[${index}]`)),
  );
  const known =
    current && registry.findItemControl(current.system, current.code ?? "");
  const options = controls.map((c) => ({
    value: controlKey(c.system, c.code),
    label: c.display,
    group:
      (c.system ?? ITEM_CONTROL_SYSTEM) === ITEM_CONTROL_SYSTEM ?
        "FHIR"
      : "Custom",
  }));
  if (
    current &&
    !controls.some((c) => controlKey(c.system, c.code) === currentKey)
  ) {
    options.unshift({
      value: controlKey(current.system, current.code),
      label:
        known ?
          `${known.display} (does not fit ${withArticle(item.type)} item)`
        : `${current.code ?? "no code"} (${current.system ?? "no system"})`,
      group: "Current",
    });
  }
  if (controls.length === 0 && !current) return null;
  const hint =
    known?.description ??
    (controls.length === 0 ?
      undefined
    : "How a form renderer should display this item");
  return (
    <Field label="Item control" htmlFor={id} hint={hint} issues={issues}>
      <Select
        id={id}
        value={currentKey}
        emptyLabel="(renderer default)"
        options={options}
        onChange={(key) =>
          update((d) => {
            if (!key) {
              setExtensionValue(
                d,
                STANDARD_EXTENSIONS.itemControl,
                "CodeableConcept",
                undefined,
              );
              return;
            }
            const def = controls.find(
              (c) => controlKey(c.system, c.code) === key,
            );
            if (!def) return;
            setExtensionValue(
              d,
              STANDARD_EXTENSIONS.itemControl,
              "CodeableConcept",
              {
                coding: [
                  {
                    system: def.system ?? ITEM_CONTROL_SYSTEM,
                    code: def.code,
                    display: def.display,
                  },
                ],
              },
            );
          })
        }
      />
    </Field>
  );
};

// --- Preview renderers ------------------------------------------------------

/** Imported JSON can hold any value in an extension. */
const numberOf = (value: unknown): number | undefined =>
  typeof value === "number" ? value : undefined;

const SliderControl = ({
  item,
  answers,
  setAnswers,
  inputId,
  disabled,
  document,
  locale,
}: PreviewItemProps) => {
  const min =
    numberOf(getExtensionValue(item, STANDARD_EXTENSIONS.minValue)) ?? 0;
  const max =
    numberOf(getExtensionValue(item, STANDARD_EXTENSIONS.maxValue)) ?? 100;
  const step =
    numberOf(getExtensionValue(item, STANDARD_EXTENSIONS.sliderStepValue)) ??
    (item.type === "integer" ? 1 : 0.1);
  const value =
    typeof answers[0]?.value === "number" ? answers[0].value : undefined;
  const type = item.type === "integer" ? "Integer" : "Decimal";
  const labelledBy = use(PreviewLabelContext);
  return (
    <div className="anvil-pv-slider">
      <span className="anvil-muted">{min}</span>
      <Slider
        id={inputId}
        dir={controlDirection({ locale, document })}
        className="flex-1"
        aria-labelledby={labelledBy}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={[value ?? min]}
        onValueChange={([next]) => {
          if (next !== undefined) setAnswers([{ type, value: next }]);
        }}
      />
      <span className="anvil-muted">{max}</span>
      <output htmlFor={inputId} className="anvil-pv-slider-value">
        {value ?? "–"}
      </output>
    </div>
  );
};

const orientation = (item: ItemData): "horizontal" | "vertical" | undefined => {
  const v = getExtensionValue<string>(
    item,
    STANDARD_EXTENSIONS.choiceOrientation,
    "Code",
  );
  return v === "horizontal" || v === "vertical" ? v : undefined;
};

const HelpText = ({ item, locale }: PreviewItemProps) => (
  <p className="anvil-pv-help">
    <Info size={14} aria-hidden /> {previewText(item.text, item._text, locale)}
  </p>
);

const isChoice = (item: ItemData) =>
  item.type === "choice" || item.type === "open-choice";

export const standardExtensionsPlugin = definePlugin({
  id: "anvil.standard-extensions",
  name: "FHIR core & SDC extensions",
  itemControls: STANDARD_ITEM_CONTROLS,
  itemTemplates: [
    {
      id: "std.slider",
      label: "Slider",
      description: "A whole number picked on a slider",
      icon: SlidersHorizontal,
      category: "Numbers",
      order: 9.5,
      create: ({ linkId }) => ({
        linkId,
        type: "integer",
        extension: [
          {
            url: STANDARD_EXTENSIONS.itemControl,
            valueCodeableConcept: {
              coding: [
                {
                  system: ITEM_CONTROL_SYSTEM,
                  code: "slider",
                  display: "Slider",
                },
              ],
            },
          },
          { url: STANDARD_EXTENSIONS.minValue, valueInteger: 0 },
          { url: STANDARD_EXTENSIONS.maxValue, valueInteger: 10 },
          { url: STANDARD_EXTENSIONS.sliderStepValue, valueInteger: 1 },
        ],
      }),
      matches: (item) => hasItemControl(item, "slider"),
    },
    {
      id: "std.dropdown",
      label: "Drop-down",
      description: "Pick one option from a drop-down list",
      icon: SquareChevronDown,
      category: "Choice",
      order: 6.5,
      create: ({ linkId }) => ({
        linkId,
        type: "choice",
        extension: [
          {
            url: STANDARD_EXTENSIONS.itemControl,
            valueCodeableConcept: {
              coding: [
                {
                  system: ITEM_CONTROL_SYSTEM,
                  code: "drop-down",
                  display: "Drop down",
                },
              ],
            },
          },
        ],
      }),
      matches: (item) => hasItemControl(item, "drop-down"),
    },
  ],
  itemFields: [
    ...unitFields,
    {
      id: "std.itemControl",
      section: "appearance",
      order: 10,
      extensionUrls: [STANDARD_EXTENSIONS.itemControl],
      component: ItemControlField,
    },
    extensionField({
      id: "std.choiceOrientation",
      section: "appearance",
      order: 20,
      url: STANDARD_EXTENSIONS.choiceOrientation,
      label: "Option layout",
      valueType: "Code",
      options: [
        { value: "vertical", label: "Vertical" },
        { value: "horizontal", label: "Horizontal" },
      ],
      appliesTo: CHOICE,
    }),
    extensionField({
      id: "std.entryFormat",
      section: "appearance",
      order: 30,
      url: STANDARD_EXTENSIONS.entryFormat,
      label: "Entry format hint",
      hint: 'Placeholder that shows the expected format, e.g. "nnn-nnnn"',
      valueType: "String",
      appliesTo: (item) =>
        item.type !== "group" &&
        item.type !== "display" &&
        item.type !== "boolean",
    }),
    extensionField({
      id: "std.sliderStepValue",
      section: "appearance",
      order: 40,
      url: STANDARD_EXTENSIONS.sliderStepValue,
      label: "Slider step",
      valueType: "Integer",
      appliesTo: (item) =>
        NUMERIC.includes(item.type) &&
        (hasItemControl(item, "slider") ||
          !!getExtension(item, STANDARD_EXTENSIONS.sliderStepValue)),
    }),
    extensionField({
      id: "std.unit",
      section: "appearance",
      order: 50,
      url: STANDARD_EXTENSIONS.unit,
      label: "Unit",
      hint: 'Unit of the answer, e.g. UCUM "kg"',
      valueType: "Coding",
      appliesTo: (item) =>
        NUMERIC.includes(item.type) ||
        (item.type === "quantity" &&
          !!getExtension(item, STANDARD_EXTENSIONS.unit)),
    }),
    extensionField({
      id: "std.hidden",
      section: "appearance",
      order: 60,
      url: STANDARD_EXTENSIONS.hidden,
      label: "Hidden",
      hint: "Not shown to the user (e.g. holds a calculated value)",
      valueType: "Boolean",
    }),
    extensionField({
      id: "std.minValue",
      section: "constraints",
      order: 20,
      url: STANDARD_EXTENSIONS.minValue,
      label: "Minimum value",
      valueType: (item) => LIMIT_VALUE_TYPES[item.type],
    }),
    extensionField({
      id: "std.maxValue",
      section: "constraints",
      order: 30,
      url: STANDARD_EXTENSIONS.maxValue,
      label: "Maximum value",
      valueType: (item) => LIMIT_VALUE_TYPES[item.type],
    }),
    extensionField({
      id: "std.minLength",
      section: "constraints",
      order: 40,
      url: STANDARD_EXTENSIONS.minLength,
      label: "Minimum length",
      valueType: "Integer",
      appliesTo: ["string", "text", "url", "open-choice"],
    }),
    extensionField({
      id: "std.maxDecimalPlaces",
      section: "constraints",
      order: 50,
      url: STANDARD_EXTENSIONS.maxDecimalPlaces,
      label: "Maximum decimal places",
      valueType: "Integer",
      appliesTo: ["decimal", "quantity"],
    }),
    extensionField({
      id: "std.regex",
      section: "constraints",
      order: 60,
      url: STANDARD_EXTENSIONS.regex,
      label: "Pattern (regex)",
      hint: "Answers must match this regular expression",
      valueType: "String",
      appliesTo: ["string", "text", "url", "open-choice"],
    }),
  ],
  extensions: [
    {
      url: STANDARD_EXTENSIONS.itemControl,
      label: "Item control",
      valueType: "CodeableConcept",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.hidden,
      label: "Hidden",
      valueType: "Boolean",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.entryFormat,
      label: "Entry format",
      valueType: "String",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.minValue,
      label: "Minimum value",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.maxValue,
      label: "Maximum value",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.minLength,
      label: "Minimum length",
      valueType: "Integer",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.maxDecimalPlaces,
      label: "Maximum decimal places",
      valueType: "Integer",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.regex,
      label: "Regex",
      valueType: "String",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.sliderStepValue,
      label: "Slider step",
      valueType: "Integer",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.unit,
      label: "Unit",
      valueType: "Coding",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.unitOption,
      label: "Unit option",
      valueType: "Coding",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.unitValueSet,
      label: "Unit value set",
      valueType: "Canonical",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.choiceOrientation,
      label: "Choice orientation",
      valueType: "Code",
      context: ["item"],
    },
    {
      url: STANDARD_EXTENSIONS.supportLink,
      label: "Support link",
      valueType: "Uri",
      context: ["item"],
    },
    {
      url: `${SD}/rendering-xhtml`,
      label: "Rendering: XHTML",
      valueType: "String",
    },
    {
      url: `${SD}/rendering-markdown`,
      label: "Rendering: Markdown",
      valueType: "Markdown",
    },
    {
      url: `${SD}/rendering-style`,
      label: "Rendering: CSS style",
      valueType: "String",
    },
    { url: `${SD}/itemWeight`, label: "Item weight", valueType: "Decimal" },
  ],
  validators: [validateStandardExtensions, validateUnits],
  // Later renderers take precedence, so the generic choice renderer comes first.
  previewRenderers: [
    {
      id: "std.choice",
      matches: isChoice,
      component: (props) => (
        <ChoiceControl {...props} orientation={orientation(props.item)} />
      ),
    },
    {
      id: "std.drop-down",
      matches: (item) => isChoice(item) && hasItemControl(item, "drop-down"),
      component: (props) => <ChoiceControl {...props} mode="select" />,
    },
    {
      id: "std.autocomplete",
      matches: (item) =>
        isChoice(item) &&
        (hasItemControl(item, "autocomplete") ||
          hasItemControl(item, "lookup")),
      component: (props) => <ChoiceControl {...props} mode="autocomplete" />,
    },
    {
      id: "std.check-box",
      matches: (item) => isChoice(item) && hasItemControl(item, "check-box"),
      component: (props) => (
        <ChoiceControl
          {...props}
          mode="checkbox"
          orientation={orientation(props.item)}
        />
      ),
    },
    {
      id: "std.slider",
      matches: (item) =>
        NUMERIC.includes(item.type) && hasItemControl(item, "slider"),
      component: SliderControl,
    },
    {
      id: "std.help",
      matches: (item) =>
        item.type === "display" &&
        (hasItemControl(item, "help") ||
          hasItemControl(item, "flyover") ||
          hasItemControl(item, "legal")),
      component: HelpText,
      replacesItem: true,
    },
    // Last entry wins: hidden items are hidden whatever else matches.
    {
      id: "std.hidden",
      matches: (item) => isHiddenDuringCapture(item),
      component: () => null,
      replacesItem: true,
    },
  ],
});
