//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Default answer controls for the preview, one per item type. Exported so
 * plugin preview renderers can reuse them.
 */
import {
  type EditorDocument,
  formatValue,
  getChoice,
  type ItemData,
  type PreviewAnswer,
  resolveValueSet,
  valuesEqual,
  valueSetCodings,
} from "@schmiedmayerlab/anvil-core";
import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type PreviewItemProps } from "../plugins/types";
import { cx } from "../ui/controls";

export interface OptionEntry {
  key: string;
  label: string;
  answer: PreviewAnswer;
}

/**
 * The answer options of an item as selectable entries. Without options, the codes of
 * the value set its answerValueSet points at, when that is contained in `document`.
 */
export const optionEntries = (
  item: ItemData,
  document?: EditorDocument,
): OptionEntry[] => {
  if (!item.answerOption?.length && document) {
    const valueSet = resolveValueSet(document.root, item.answerValueSet);
    if (valueSet) {
      return valueSetCodings(valueSet).map((coding, i) => ({
        key: `vs${i}`,
        label: coding.display ?? coding.code ?? `Option ${i + 1}`,
        answer: { type: "Coding", value: coding },
      }));
    }
  }
  return (item.answerOption ?? []).flatMap((o, i) => {
    const v = getChoice(o, "value");
    if (!v) return [];
    // Respondents see the display text; codes are for the editor.
    const label =
      v.type === "Coding" ?
        ((v.value as { display?: string; code?: string }).display ??
        (v.value as { code?: string }).code)
      : formatValue(v.type, v.value);
    return [
      {
        key: String(i),
        label: label === undefined || label === "" ? `Option ${i + 1}` : label,
        answer: { type: v.type, value: v.value },
      },
    ];
  });
};

// Keep selection provenance with the answer through the existing control API.
export const fromOption = Symbol("fromOption");
export type AnswerWithOrigin = PreviewAnswer & { [fromOption]?: boolean };

/** Shown in place of a choice control that has no options to offer. */
const NoOptionsNote = ({ valueSet }: { valueSet: string | undefined }) => {
  let note: ReactNode = "No answer options yet.";
  if (valueSet?.startsWith("#")) {
    note = (
      <>
        The value set <code>{valueSet}</code> has no codes yet.
      </>
    );
  } else if (valueSet) {
    note = (
      <>
        Answers come from <code>{valueSet}</code> (not expanded in the preview).
      </>
    );
  }
  return <div className="anvil-pv-note">{note}</div>;
};

export interface ChoiceControlProps extends PreviewItemProps {
  mode?: "radio" | "checkbox" | "select" | "autocomplete";
  orientation?: "horizontal" | "vertical";
}

const AutocompleteControl = ({
  inputId,
  disabled,
  label,
  entries,
  onSelect,
}: {
  inputId: string;
  disabled: boolean;
  label: string;
  entries: OptionEntry[];
  onSelect: (entry: OptionEntry) => void;
}) => {
  const [search, setSearch] = useState<{ label: string; text: string } | null>(
    null,
  );
  if (search && search.label !== label) setSearch(null);

  return (
    <>
      <input
        id={inputId}
        className="anvil-pv-input"
        list={`${inputId}-list`}
        disabled={disabled}
        value={search?.text ?? label}
        placeholder="Start typing…"
        onChange={(event) => {
          const text = event.target.value;
          const match = entries.find((entry) => entry.label === text);
          if (match) {
            setSearch(null);
            onSelect(match);
          } else {
            setSearch({ label, text });
          }
        }}
      />
      <datalist id={`${inputId}-list`}>
        {entries.map((entry) => (
          <option key={entry.key} value={entry.label} />
        ))}
      </datalist>
    </>
  );
};

/** Choice from answer options as radios, checkboxes, a drop-down or a type-ahead, plus "other" for open-choice. */
export const ChoiceControl = ({
  item,
  answers,
  setAnswers,
  inputId,
  disabled,
  mode,
  orientation,
  document,
}: ChoiceControlProps) => {
  const entries = optionEntries(item, document);
  const multiple = item.repeats === true;
  const effective = mode ?? (multiple ? "checkbox" : "radio");
  const openChoice = item.type === "open-choice";
  const isOptionAnswer = (answer: AnswerWithOrigin, entry: OptionEntry) =>
    !(openChoice && answer.type === "String" && answer[fromOption] === false) &&
    answer.type === entry.answer.type &&
    valuesEqual(answer.type, answer.value, entry.answer.value);
  const isListed = (answer: PreviewAnswer) =>
    entries.some((entry) => isOptionAnswer(answer, entry));
  const optionAnswers = answers.filter(isListed);
  const otherAnswers = answers.filter((answer) => !isListed(answer));
  const other = otherAnswers.find((a) => a.type === "String");
  const isSelected = (entry: OptionEntry) =>
    optionAnswers.some((answer) => isOptionAnswer(answer, entry));

  if (entries.length === 0) {
    return <NoOptionsNote valueSet={item.answerValueSet} />;
  }

  const toggle = (entry: OptionEntry, on: boolean) => {
    if (!multiple) {
      setAnswers(on ? [entry.answer] : []);
      return;
    }
    const rest = answers.filter((answer) => !isOptionAnswer(answer, entry));
    setAnswers(on ? [...rest, entry.answer] : rest);
  };

  let control;
  if (effective === "select" || effective === "autocomplete") {
    const selected = entries.find(isSelected);
    if (effective === "autocomplete") {
      control = (
        <AutocompleteControl
          inputId={inputId}
          disabled={disabled}
          label={selected?.label ?? ""}
          entries={entries}
          onSelect={(entry) => toggle(entry, true)}
        />
      );
    } else {
      control = (
        <select
          id={inputId}
          className="anvil-pv-input"
          disabled={disabled}
          multiple={multiple}
          value={
            multiple ?
              entries.filter(isSelected).map((entry) => entry.key)
            : (selected?.key ?? "")
          }
          onChange={(event) => {
            const keys =
              multiple ?
                [...event.target.selectedOptions].map((o) => o.value)
              : [event.target.value];
            setAnswers([
              ...entries
                .filter((x) => keys.includes(x.key))
                .map((x) => x.answer),
              ...otherAnswers,
            ]);
          }}
        >
          {!multiple && <option value="">Select…</option>}
          {entries.map((entry) => (
            <option key={entry.key} value={entry.key}>
              {entry.label}
            </option>
          ))}
        </select>
      );
    }
  } else {
    const kind = effective === "checkbox" || multiple ? "checkbox" : "radio";
    control = (
      <div
        className={cx(
          "anvil-pv-options",
          orientation === "horizontal" && "anvil-pv-horizontal",
        )}
        role={kind === "radio" ? "radiogroup" : "group"}
        id={inputId}
      >
        {entries.map((entry) => (
          <label key={entry.key} className="anvil-pv-option">
            <input
              type={kind}
              name={inputId}
              disabled={disabled}
              checked={isSelected(entry)}
              onChange={(event) => toggle(entry, event.target.checked)}
            />
            <span>{entry.label}</span>
          </label>
        ))}
      </div>
    );
  }

  return (
    <>
      {control}
      {openChoice && (
        <input
          className="anvil-pv-input anvil-pv-other"
          placeholder="Other…"
          disabled={disabled}
          value={typeof other?.value === "string" ? other.value : ""}
          onChange={(event) => {
            const keep = multiple ? optionAnswers : [];
            const answer: AnswerWithOrigin = {
              type: "String",
              value: event.target.value,
              [fromOption]: false,
            };
            setAnswers(event.target.value ? [...keep, answer] : keep);
          }}
        />
      )}
    </>
  );
};

/** One input for one value of a simple type. */
const SingleInput = ({
  item,
  answer,
  onChange,
  inputId,
  disabled,
}: {
  item: ItemData;
  answer: PreviewAnswer | undefined;
  onChange: (answer: PreviewAnswer | undefined) => void;
  inputId: string;
  disabled: boolean;
}) => {
  const v = answer?.value;
  const text = (type: string) => (value: string) =>
    onChange(value === "" ? undefined : { type, value });
  switch (item.type) {
    case "integer":
    case "decimal": {
      const type = item.type === "integer" ? "Integer" : "Decimal";
      return (
        <input
          id={inputId}
          className="anvil-pv-input anvil-pv-narrow"
          type="number"
          step={item.type === "integer" ? 1 : "any"}
          disabled={disabled}
          value={typeof v === "number" ? v : ""}
          onChange={(event) =>
            onChange(
              event.target.value === "" ?
                undefined
              : { type, value: Number(event.target.value) },
            )
          }
        />
      );
    }
    case "date":
      return (
        <input
          id={inputId}
          className="anvil-pv-input anvil-pv-narrow"
          type="date"
          disabled={disabled}
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("Date")(event.target.value)}
        />
      );
    case "dateTime":
      return (
        <input
          id={inputId}
          className="anvil-pv-input anvil-pv-narrow"
          type="datetime-local"
          disabled={disabled}
          value={typeof v === "string" ? v.slice(0, 16) : ""}
          onChange={(event) => text("DateTime")(event.target.value)}
        />
      );
    case "time":
      return (
        <input
          id={inputId}
          className="anvil-pv-input anvil-pv-narrow"
          type="time"
          step={1}
          disabled={disabled}
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("Time")(event.target.value)}
        />
      );
    case "text":
      return (
        <textarea
          id={inputId}
          className="anvil-pv-input"
          rows={3}
          disabled={disabled}
          maxLength={item.maxLength}
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("String")(event.target.value)}
        />
      );
    case "url":
      return (
        <input
          id={inputId}
          className="anvil-pv-input"
          type="url"
          disabled={disabled}
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("Uri")(event.target.value)}
        />
      );
    case "reference":
      return (
        <input
          id={inputId}
          className="anvil-pv-input"
          placeholder="ResourceType/id"
          disabled={disabled}
          value={(v as { reference?: string } | undefined)?.reference ?? ""}
          onChange={(event) =>
            onChange(
              event.target.value ?
                { type: "Reference", value: { reference: event.target.value } }
              : undefined,
            )
          }
        />
      );
    case "attachment":
      return (
        <input
          id={inputId}
          className="anvil-pv-input"
          type="file"
          disabled={disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            onChange(
              file ?
                {
                  type: "Attachment",
                  value: {
                    title: file.name,
                    contentType: file.type,
                    size: file.size,
                  },
                }
              : undefined,
            );
          }}
        />
      );
    case "quantity": {
      const q = (v as { value?: number; unit?: string } | undefined) ?? {};
      return (
        <span className="anvil-pv-quantity-input">
          <input
            id={inputId}
            className="anvil-pv-input anvil-pv-narrow"
            type="number"
            step="any"
            disabled={disabled}
            value={q.value ?? ""}
            onChange={(event) =>
              onChange(
                event.target.value === "" ?
                  undefined
                : {
                    type: "Quantity",
                    value: { ...q, value: Number(event.target.value) },
                  },
              )
            }
          />
          <input
            className="anvil-pv-input anvil-pv-narrow"
            placeholder="unit"
            aria-label="Unit"
            disabled={disabled}
            value={q.unit ?? ""}
            onChange={(event) =>
              onChange({
                type: "Quantity",
                value: { ...q, unit: event.target.value || undefined },
              })
            }
          />
        </span>
      );
    }
    default:
      return (
        <input
          id={inputId}
          className="anvil-pv-input"
          disabled={disabled}
          maxLength={item.maxLength}
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("String")(event.target.value)}
        />
      );
  }
};

/** Yes / no radios (a checkbox could not show "not answered"). */
export const BooleanControl = ({
  answers,
  setAnswers,
  inputId,
  disabled,
}: PreviewItemProps) => {
  const value = answers[0]?.value;
  return (
    <div
      className="anvil-pv-options anvil-pv-horizontal"
      role="radiogroup"
      id={inputId}
    >
      {[true, false].map((b) => (
        <label key={String(b)} className="anvil-pv-option">
          <input
            type="radio"
            name={inputId}
            disabled={disabled}
            checked={value === b}
            onChange={() => setAnswers([{ type: "Boolean", value: b }])}
          />
          <span>{b ? "Yes" : "No"}</span>
        </label>
      ))}
      {value !== undefined && (
        <button
          type="button"
          className="anvil-pv-clear"
          onClick={() => setAnswers([])}
          disabled={disabled}
        >
          Clear
        </button>
      )}
    </div>
  );
};

/** The default control for an item, by type. Handles `repeats` for non-choice types. */
export const DefaultControl = (props: PreviewItemProps) => {
  const { item, answers, setAnswers, inputId, disabled } = props;
  if (item.type === "display" || item.type === "group") return null;
  if (item.type === "boolean") return <BooleanControl {...props} />;
  if (
    item.type === "choice" ||
    item.type === "open-choice" ||
    (item.answerOption?.length ?? 0) > 0
  )
    return <ChoiceControl {...props} />;
  if (!item.repeats) {
    return (
      <SingleInput
        item={item}
        answer={answers[0]}
        inputId={inputId}
        disabled={disabled}
        onChange={(a) => setAnswers(a ? [a] : [])}
      />
    );
  }
  // Always one empty row at the end; typing into it adds an answer.
  const rows: Array<PreviewAnswer | undefined> = [...answers, undefined];
  return (
    <div className="anvil-pv-repeats">
      {rows.map((answer, i) => (
        <div key={i} className="anvil-pv-repeat">
          <SingleInput
            item={item}
            answer={answer}
            inputId={i === 0 ? inputId : `${inputId}-${i}`}
            disabled={disabled}
            onChange={(a) => {
              const next = [...rows];
              next[i] = a;
              setAnswers(
                next.filter((x): x is PreviewAnswer => x !== undefined),
              );
            }}
          />
          {answer && (
            <button
              type="button"
              className="anvil-pv-clear"
              aria-label="Remove answer"
              onClick={() => setAnswers(answers.filter((_, j) => j !== i))}
            >
              <X size={14} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
};
