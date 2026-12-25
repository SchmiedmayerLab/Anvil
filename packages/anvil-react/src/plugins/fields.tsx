//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Builders for the most common kind of plugin field: one that edits a single
 * extension. A plugin can add a field with one call instead of writing a
 * component, e.g.
 *
 *   extensionField({
 *     id: 'acme.sliderLabel',
 *     section: 'appearance',
 *     url: 'https://acme.org/fhir/StructureDefinition/slider-label',
 *     label: 'Slider label',
 *     valueType: 'String',
 *     appliesTo: ['integer', 'decimal'],
 *   })
 */
import {
  choiceKeys,
  type CodeableConcept,
  type Coding,
  type Element,
  getExtension,
  getExtensionValue,
  isObject,
  issueIsAt,
  type ItemData,
  preservesDecimal,
  type QuestionnaireItemType,
  setExtensionValue,
  type UpdateOptions,
} from "@schmiedmayerlab/anvil-core";
import type { Draft } from "immer";
import { useId, useState } from "react";
import { useItemIssues } from "../store/context";
import {
  Checkbox,
  Field,
  Select,
  ValueInput,
  applyValueEdit,
} from "../ui/controls";
import {
  type ItemField,
  type ItemFieldProps,
  type QuestionnaireField,
  type QuestionnaireFieldProps,
} from "./types";

export type ExtensionOption =
  { value: string | number; label: string } | (Coding & { label?: string });

export interface ExtensionFieldOptions {
  id: string;
  /** Inspector section. Fields in a section no plugin defines show under "Other". */
  section: string;
  order?: number;
  url: string;
  label: string;
  hint?: string;
  /**
   * The `value[x]` type, e.g. "Integer", "Code", "Coding", "CodeableConcept".
   * A function picks it per item (minValue follows the item's type, for example);
   * returning undefined hides the field.
   */
  valueType: string | ((item: ItemData) => string | undefined);
  /** Offer a fixed list of values. For Coding / CodeableConcept, list Codings. */
  options?: readonly ExtensionOption[];
  /** For Boolean: show a checkbox (default; unchecked removes the extension) or a true/false/unset select. */
  booleanStyle?: "checkbox" | "select";
  /** Item types (or a predicate) the field applies to. Default: all items. */
  appliesTo?: readonly QuestionnaireItemType[] | ((item: ItemData) => boolean);
}

/** Text of an extension value for a select, which only holds strings. */
const valueText = (value: unknown): string =>
  typeof value === "object" && value !== null ?
    JSON.stringify(value)
  : String(value);

const optionKey = (o: ExtensionOption): string =>
  "value" in o && o.value !== undefined && !("code" in o) ?
    valueText(o.value)
  : `${(o as Coding).system ?? ""}|${(o as Coding).code ?? ""}`;

const optionLabel = (o: ExtensionOption): string => {
  if ("label" in o && o.label) return o.label;
  const c = o as Coding;
  return c.display ?? c.code ?? "";
};

interface EditorProps {
  element: Element;
  url: string;
  label: string;
  hint?: string;
  valueType: string;
  options?: readonly ExtensionOption[];
  booleanStyle?: "checkbox" | "select";
  issuesFor: string | null;
  coalesceKey: string;
  update: (
    recipe: (draft: Draft<Element>) => void,
    options?: UpdateOptions,
  ) => void;
}

const ExtensionValueEditor = ({
  element,
  url,
  label,
  hint,
  valueType,
  options,
  booleanStyle,
  issuesFor,
  coalesceKey,
  update,
}: EditorProps) => {
  const id = useId();
  const [inputError, setInputError] = useState<string>();
  const raw = getExtensionValue(element, url);
  const storedType = choiceKeys(getExtension(element, url), "value")[0]?.slice(
    5,
  );
  const index =
    element.extension?.findIndex(
      (extension) => isObject(extension) && extension.url === url,
    ) ?? -1;
  const issues = useItemIssues(issuesFor, "extension").filter(
    (i) => index >= 0 && issueIsAt(i, `extension[${index}]`),
  );
  const set = (value: unknown, coalesce = false) =>
    update(
      (draft) => setExtensionValue(draft, url, valueType, value),
      coalesce ? { coalesce: coalesceKey } : undefined,
    );

  if (valueType === "Boolean" && booleanStyle !== "select") {
    return (
      <Checkbox
        checked={raw === true}
        onChange={(v) => set(v)}
        label={label}
        hint={hint}
      />
    );
  }

  let input;
  if (options && (valueType === "Coding" || valueType === "CodeableConcept")) {
    const coding =
      valueType === "Coding" ?
        (raw as Coding | undefined)
      : (raw as CodeableConcept | undefined)?.coding?.[0];
    // Codings may share a system and code and differ only in display, so each
    // option is selected by its position. A stored coding selects the option
    // with the same display if there is one, or else the first with its code.
    // Options of a Coding or CodeableConcept field are Codings.
    const codings = options as ReadonlyArray<Coding & { label?: string }>;
    let current: string | undefined;
    if (coding) {
      const sameCode = (o: Coding) =>
        (o.system ?? "") === (coding.system ?? "") &&
        (o.code ?? "") === (coding.code ?? "");
      const exact = codings.findIndex(
        (o) => sameCode(o) && (o.display ?? "") === (coding.display ?? ""),
      );
      const match = exact >= 0 ? exact : codings.findIndex(sameCode);
      current =
        match >= 0 ?
          String(match)
        : `${coding.system ?? ""}|${coding.code ?? ""}`;
    }
    input = (
      <Select
        id={id}
        value={current}
        emptyLabel="(none)"
        options={codings.map((o, position) => ({
          value: String(position),
          label: optionLabel(o),
        }))}
        onChange={(key) => {
          const o = key === undefined ? undefined : codings[Number(key)];
          if (!o) {
            set(undefined);
            return;
          }
          const c: Coding = {};
          if (o.system) c.system = o.system;
          if (o.code) c.code = o.code;
          if (o.display) c.display = o.display;
          set(valueType === "Coding" ? c : { coding: [c] });
        }}
      />
    );
  } else if (options) {
    const numeric = [
      "Integer",
      "Decimal",
      "PositiveInt",
      "UnsignedInt",
    ].includes(valueType);
    input = (
      <Select
        id={id}
        value={raw === undefined ? undefined : valueText(raw)}
        emptyLabel="(none)"
        options={options.map((o) => ({
          value: optionKey(o),
          label: optionLabel(o),
        }))}
        onChange={(v) => {
          if (v !== undefined && numeric) {
            const number = Number(v);
            if (!preservesDecimal(v, number)) {
              setInputError(
                "This option cannot be stored without losing precision.",
              );
              return;
            }
            set(number);
          } else {
            set(v);
          }
          setInputError(undefined);
        }}
      />
    );
  } else {
    input = (
      <ValueInput
        aria-label={label}
        type={valueType}
        value={raw}
        onChange={(v, member) => {
          if (member === undefined || storedType !== valueType) {
            set(v, true);
          } else {
            update(
              (draft) => {
                const extension = getExtension(draft, url);
                if (!extension) return;
                applyValueEdit(extension, `value${valueType}`, v, member);
                if (extension[`value${valueType}`] === undefined) {
                  setExtensionValue(draft, url, valueType, undefined);
                }
              },
              { coalesce: coalesceKey },
            );
          }
        }}
      />
    );
  }

  const typeMismatch =
    storedType && storedType !== valueType ?
      `Stored as value${storedType}; editing replaces it with value${valueType}`
    : undefined;
  return (
    <Field
      label={label}
      hint={hint}
      htmlFor={id}
      issues={issues}
      error={inputError ?? typeMismatch}
    >
      {input}
    </Field>
  );
};

const appliesToItem = (
  appliesTo: ExtensionFieldOptions["appliesTo"],
  item: ItemData,
): boolean => {
  if (!appliesTo) return true;
  return typeof appliesTo === "function" ?
      appliesTo(item)
    : appliesTo.includes(item.type);
};

/** A field that edits one extension on the selected item. */
export const extensionField = (options: ExtensionFieldOptions): ItemField => {
  const resolveType = (item: ItemData) =>
    typeof options.valueType === "function" ?
      options.valueType(item)
    : options.valueType;
  const Component = ({ item, uid, update }: ItemFieldProps) => {
    const valueType = resolveType(item);
    if (!valueType) return null;
    return (
      <ExtensionValueEditor
        element={item}
        url={options.url}
        label={options.label}
        hint={options.hint}
        valueType={valueType}
        options={options.options}
        booleanStyle={options.booleanStyle}
        issuesFor={uid}
        coalesceKey={`${uid}:${options.id}`}
        update={update}
      />
    );
  };
  Component.displayName = `ExtensionField(${options.id})`;
  return {
    id: options.id,
    section: options.section,
    order: options.order,
    extensionUrls: [options.url],
    appliesTo: (item) =>
      appliesToItem(options.appliesTo, item) && resolveType(item) !== undefined,
    component: Component,
  };
};

/** A field that edits one extension on the questionnaire itself. */
export const questionnaireExtensionField = (
  options: Omit<ExtensionFieldOptions, "appliesTo" | "valueType"> & {
    valueType: string;
  },
): QuestionnaireField => {
  const Component = ({ data, update }: QuestionnaireFieldProps) => (
    <ExtensionValueEditor
      element={data}
      url={options.url}
      label={options.label}
      hint={options.hint}
      valueType={options.valueType}
      options={options.options}
      booleanStyle={options.booleanStyle}
      issuesFor={null}
      coalesceKey={`root:${options.id}`}
      update={update}
    />
  );
  Component.displayName = `QuestionnaireExtensionField(${options.id})`;
  return {
    id: options.id,
    section: options.section,
    order: options.order,
    extensionUrls: [options.url],
    component: Component,
  };
};
