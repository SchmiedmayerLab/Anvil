//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  answerUnitIndex,
  type Coding,
  type EditorDocument,
  type ItemData,
  type PreviewAnswer,
  type Quantity,
  getExtensionValue,
  hasUnits,
  isObject,
  answerQuantityUnit,
  UNIT_VALUE_SET_URL,
  unitChoiceIndex,
  unitChoices,
  unitLabel,
} from "@schmiedmayerlab/anvil-core";
import { Input } from "@schmiedmayerlab/grove-design-system/components/Input";
import { NativeSelect } from "@schmiedmayerlab/grove-design-system/components/NativeSelect";
import { useState } from "react";
import { useUi } from "../ui/locale";
import { suggestionsFor } from "./Autocomplete";
import { previewText } from "./language";

export const QuantityInput = ({
  item,
  document,
  answer,
  onChange,
  inputId,
  labelledBy,
  required,
  disabled,
  locale,
}: {
  item: ItemData;
  document: EditorDocument;
  answer?: PreviewAnswer;
  onChange: (answer: PreviewAnswer | undefined) => void;
  inputId: string;
  labelledBy?: string;
  required?: boolean;
  disabled: boolean;
  locale?: Intl.Locale;
}) => {
  const { locale: uiLocale, t } = useUi();
  const [picked, setPicked] = useState<Coding>();
  const declared = hasUnits(item);
  const units = declared ? unitChoices(item, document) : [];
  const quantity = isObject<Quantity>(answer?.value) ? answer.value : {};
  const { unit, ...other } = quantity;
  delete other.code;
  delete other.system;
  const answered = answerUnitIndex(units, item, quantity, document.root);
  const pending = unitChoiceIndex(units, picked);
  if (quantity.value !== undefined && picked) setPicked(undefined);
  const preferred = pending >= 0 ? pending : answered;
  const selected =
    quantity.value !== undefined ? answered : Math.max(0, preferred);
  const unavailable = declared && units.length === 0;
  const label = (choice: Coding) =>
    previewText(choice.display, choice._display, locale) ?? unitLabel(choice);
  const write = (value: Quantity) => onChange({ type: "Quantity", value });
  // As in Grove, a chosen unit is recorded as the question gives it: the system and display
  // of the first option with its code, and only unit text without a system.
  const writeCoded = (value: number, choice: Coding) =>
    write({
      ...other,
      value,
      ...answerQuantityUnit(item, choice.code, document.root),
    });
  const reference = getExtensionValue<string>(
    item,
    UNIT_VALUE_SET_URL,
    "Canonical",
  );
  const fixed = units.length === 1 && selected === 0 ? units[0] : undefined;
  const unitLabelId = `${inputId}-unit-label`;
  const unitLabelledBy =
    item.repeats && labelledBy ? `${labelledBy} ${unitLabelId}` : undefined;
  const unitName =
    unitLabelledBy ?
      { "aria-labelledby": unitLabelledBy }
    : { "aria-label": t("unit") };
  const options = suggestionsFor(
    units.map((choice, i) => ({
      key: String(i),
      label: label(choice),
      answer: { type: "Coding", value: choice },
    })),
    t,
  );
  return (
    <>
      <span className="anvil-pv-quantity-input">
        <Input
          id={inputId}
          aria-labelledby={labelledBy}
          aria-required={required}
          className="max-w-55"
          type="number"
          step="any"
          disabled={disabled || unavailable || (declared && selected < 0)}
          aria-describedby={unavailable ? `${inputId}-units` : undefined}
          value={quantity.value ?? ""}
          onChange={(event) => {
            const text = event.target.value;
            if (!text) onChange(undefined);
            else if (!declared) write({ ...quantity, value: Number(text) });
            else {
              const choice = fixed ?? units[selected];
              if (choice) writeCoded(Number(text), choice);
            }
          }}
        />
        {unitLabelledBy && (
          <span hidden id={unitLabelId} lang={uiLocale}>
            {t("unit")}
          </span>
        )}
        {!declared && (
          <Input
            className="max-w-55"
            placeholder={t("unitPlaceholder")}
            lang={uiLocale}
            {...unitName}
            disabled={disabled}
            value={unit ?? ""}
            onChange={(event) =>
              write({ ...other, unit: event.target.value || undefined })
            }
          />
        )}
        {fixed && <span className="anvil-pv-unit">{label(fixed)}</span>}
        {units.length > 0 && !fixed && (
          <NativeSelect
            className="max-w-55"
            lang={uiLocale}
            {...unitName}
            disabled={disabled}
            value={selected < 0 ? "" : selected}
            onChange={(event) => {
              if (event.target.value === "") return;
              const choice = units[Number(event.target.value)];
              if (!choice) return;
              if (quantity.value === undefined) setPicked(choice);
              else writeCoded(quantity.value, choice);
            }}
          >
            {selected < 0 && (
              <option value="" disabled>
                {t("selectUnit")}
              </option>
            )}
            {options.map(({ entry, text }) => (
              <option key={entry.key} value={entry.key}>
                {text}
              </option>
            ))}
          </NativeSelect>
        )}
      </span>
      {unavailable && (
        <p id={`${inputId}-units`} className="anvil-pv-note" lang={uiLocale}>
          {typeof reference === "string" && reference ?
            t("noPreviewUnitSet", { reference })
          : t("noPreviewUnits")}
        </p>
      )}
    </>
  );
};
