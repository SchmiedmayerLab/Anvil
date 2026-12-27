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
  type Coding,
  type EditorDocument,
  type Extension,
  formatValue,
  getChoice,
  isValidPreviewTemporalValue,
  type ItemData,
  objectsOf,
  type PreviewAnswer,
  resolveValueSet,
  valuesEqual,
  valueSetCodings,
} from "@schmiedmayerlab/anvil-core";
import { X } from "lucide-react";
import { createContext, use } from "react";
import { type PreviewItemProps } from "../plugins/types";
import { cx } from "../ui/controls";
import { uiText, useUi, type UiText } from "../ui/locale";
import { Autocomplete, type OptionEntry } from "./Autocomplete";
import { previewText } from "./language";
import { QuantityInput } from "./QuantityInput";

export type { OptionEntry } from "./Autocomplete";

export const PreviewLabelContext = createContext<string | undefined>(undefined);
/** Whether the control in context answers a required question; only the first row of a repeat is. */
export const PreviewRequiredContext = createContext(false);
const useRequired = () => use(PreviewRequiredContext) || undefined;

const OPTION_EXCLUSIVE_URL =
  "http://hl7.org/fhir/StructureDefinition/questionnaire-optionExclusive";

/**
 * The answer options of an item as selectable entries. Without options, the codes of
 * the value set its answerValueSet points at, when that is contained in `document`.
 */
export const optionEntries = (
  item: ItemData,
  document?: EditorDocument,
  locale?: Intl.Locale,
  t: UiText = uiText("en").t,
): OptionEntry[] => {
  if (!item.answerOption?.length && document) {
    const valueSet = resolveValueSet(document.root, item.answerValueSet);
    if (valueSet) {
      return valueSetCodings(valueSet).map((coding, i) => ({
        key: `vs${i}`,
        label: coding.display ?? coding.code ?? t("option", { number: i + 1 }),
        answer: { type: "Coding", value: coding },
      }));
    }
  }
  return (item.answerOption ?? []).flatMap((o, i) => {
    const v = getChoice(o, "value");
    if (!v) return [];
    // Respondents see the display text; codes are for the editor.
    const coding = v.type === "Coding" ? (v.value as Coding) : undefined;
    let label: string | undefined;
    if (coding)
      label =
        previewText(coding.display, coding._display, locale) ?? coding.code;
    else if (v.type === "String")
      label = previewText(v.value, o._valueString, locale);
    else label = formatValue(v.type, v.value);
    return [
      {
        key: String(i),
        label:
          label === undefined || label === "" ?
            t("option", { number: i + 1 })
          : label,
        answer: { type: v.type, value: v.value },
        exclusive:
          v.type === "Coding" &&
          objectsOf<Extension>(o.extension).find(
            ({ url }) => url === OPTION_EXCLUSIVE_URL,
          )?.valueBoolean === true,
      },
    ];
  });
};

// Keep selection provenance with the answer through the existing control API.
export const fromOption = Symbol("fromOption");
export type AnswerWithOrigin = PreviewAnswer & {
  [fromOption]?: boolean;
  key?: string;
};

/** Shown in place of a choice control that has no options to offer. */
const NoOptionsNote = ({ valueSet }: { valueSet: string | undefined }) => {
  const { locale, t } = useUi();
  let note = t("noOptions");
  if (valueSet?.startsWith("#")) note = t("emptySet", { reference: valueSet });
  else if (valueSet) note = t("externalSet", { reference: valueSet });
  return (
    <div className="anvil-pv-note" lang={locale}>
      {note}
    </div>
  );
};

export interface ChoiceControlProps extends PreviewItemProps {
  mode?: "radio" | "checkbox" | "select" | "autocomplete";
  orientation?: "horizontal" | "vertical";
}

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
  locale,
}: ChoiceControlProps) => {
  const { locale: uiLocale, t } = useUi();
  const labelledBy = use(PreviewLabelContext);
  const required = useRequired();
  const entries = optionEntries(item, document, locale, t);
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
  const other: AnswerWithOrigin | undefined = otherAnswers.find(
    (a) => a.type === "String",
  );
  const isSelected = (entry: OptionEntry) =>
    optionAnswers.some((answer) => isOptionAnswer(answer, entry));

  if (entries.length === 0) {
    return <NoOptionsNote valueSet={item.answerValueSet} />;
  }

  const toggle = (entry: OptionEntry, on: boolean) => {
    if (!multiple || (on && entry.exclusive)) {
      setAnswers(on ? [entry.answer] : []);
      return;
    }
    const rest = answers.filter(
      (answer) =>
        !isOptionAnswer(answer, entry) &&
        !(on && entries.some((x) => x.exclusive && isOptionAnswer(answer, x))),
    );
    setAnswers(on ? [...rest, entry.answer] : rest);
  };

  /** Selects the entries of a list; a newly selected exclusive option replaces the others. */
  const selectAll = (chosen: OptionEntry[]) => {
    const added = chosen.filter((entry) => !isSelected(entry));
    const exclusive = added.find((entry) => entry.exclusive);
    if (exclusive) {
      setAnswers([exclusive.answer]);
      return;
    }
    const kept =
      added.length > 0 ? chosen.filter((entry) => !entry.exclusive) : chosen;
    setAnswers([...kept.map(({ answer }) => answer), ...otherAnswers]);
  };

  let control;
  if (effective === "select" || effective === "autocomplete") {
    const selected = entries.find(isSelected);
    if (effective === "autocomplete") {
      control = (
        <Autocomplete
          inputId={inputId}
          required={required}
          disabled={disabled}
          selected={selected}
          entries={entries}
          onSelect={(entry) => toggle(entry, true)}
        />
      );
    } else {
      control = (
        <select
          id={inputId}
          className="anvil-pv-input"
          aria-required={required}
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
            selectAll(entries.filter((entry) => keys.includes(entry.key)));
          }}
        >
          {!multiple && (
            <option value="" lang={uiLocale}>
              {t("select")}
            </option>
          )}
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
        aria-labelledby={labelledBy}
        aria-required={kind === "radio" ? required : undefined}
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
        <span hidden id={`${inputId}-other-label`} lang={uiLocale}>
          {t("otherAnswer")}
        </span>
      )}
      {openChoice && (
        <input
          className="anvil-pv-input anvil-pv-other"
          aria-labelledby={
            labelledBy ?
              `${labelledBy} ${inputId}-other-label`
            : `${inputId}-other-label`
          }
          placeholder={t("other")}
          lang={uiLocale}
          disabled={disabled}
          value={typeof other?.value === "string" ? other.value : ""}
          onChange={(event) => {
            const keep = multiple ? optionAnswers : [];
            const answer: AnswerWithOrigin = {
              type: "String",
              value: event.target.value,
              [fromOption]: false,
              key: other?.key,
            };
            setAnswers(event.target.value ? [...keep, answer] : keep);
          }}
        />
      )}
    </>
  );
};

const TemporalInput = ({
  type,
  value,
  onChange,
  inputId,
  disabled,
}: {
  type: "Time" | "DateTime";
  value: string;
  onChange: (value: string) => void;
  inputId: string;
  disabled: boolean;
}) => {
  const labelledBy = use(PreviewLabelContext);
  const required = useRequired();
  const { locale, t } = useUi();
  const invalid = value !== "" && !isValidPreviewTemporalValue(type, value);
  const hintId = inputId + "-format";
  return (
    <div>
      <input
        id={inputId}
        aria-labelledby={labelledBy}
        aria-required={required}
        disabled={disabled}
        className="anvil-pv-input"
        type="text"
        dir="ltr"
        spellCheck={false}
        autoComplete="off"
        aria-describedby={hintId}
        aria-invalid={invalid || undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="anvil-pv-note" id={hintId} lang={locale}>
        {t(type === "Time" ? "previewTimeFormat" : "previewDateTimeFormat")}
        {invalid && <> {t("previewInvalidTemporal")}</>}
      </div>
    </div>
  );
};

/** One input for one value of a simple type. */
const SingleInput = ({
  item,
  answer,
  onChange,
  inputId,
  disabled,
  document,
  locale,
}: {
  item: ItemData;
  answer: PreviewAnswer | undefined;
  onChange: (answer: PreviewAnswer | undefined) => void;
  inputId: string;
  disabled: boolean;
  document: EditorDocument;
  locale?: Intl.Locale;
}) => {
  const labelledBy = use(PreviewLabelContext);
  const field = {
    id: inputId,
    "aria-labelledby": labelledBy,
    "aria-required": useRequired(),
    disabled,
  };
  const v = answer?.value;
  const text = (type: string) => (value: string) =>
    onChange(value === "" ? undefined : { type, value });
  switch (item.type) {
    case "integer":
    case "decimal": {
      const type = item.type === "integer" ? "Integer" : "Decimal";
      return (
        <input
          {...field}
          className="anvil-pv-input anvil-pv-narrow"
          type="number"
          step={item.type === "integer" ? 1 : "any"}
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
          {...field}
          className="anvil-pv-input anvil-pv-narrow"
          type="date"
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("Date")(event.target.value)}
        />
      );
    case "dateTime":
    case "time": {
      const type = item.type === "time" ? "Time" : "DateTime";
      return (
        <TemporalInput
          type={type}
          value={typeof v === "string" ? v : ""}
          onChange={text(type)}
          inputId={inputId}
          disabled={disabled}
        />
      );
    }
    case "text":
      return (
        <textarea
          {...field}
          className="anvil-pv-input"
          rows={3}
          maxLength={item.maxLength}
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("String")(event.target.value)}
        />
      );
    case "url":
      return (
        <input
          {...field}
          className="anvil-pv-input"
          type="url"
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("Uri")(event.target.value)}
        />
      );
    case "reference":
      return (
        <input
          {...field}
          className="anvil-pv-input"
          placeholder="ResourceType/id"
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
          {...field}
          className="anvil-pv-input"
          type="file"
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
    case "quantity":
      return (
        <QuantityInput
          item={item}
          answer={answer}
          onChange={onChange}
          inputId={inputId}
          labelledBy={labelledBy}
          required={field["aria-required"]}
          disabled={disabled}
          document={document}
          locale={locale}
        />
      );
    default:
      return (
        <input
          {...field}
          className="anvil-pv-input"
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
  const { locale: uiLocale, t } = useUi();
  const labelledBy = use(PreviewLabelContext);
  const value = answers[0]?.value;
  return (
    <div
      className="anvil-pv-options anvil-pv-horizontal"
      role="radiogroup"
      id={inputId}
      aria-labelledby={labelledBy}
      aria-required={useRequired()}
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
          <span lang={uiLocale}>{t(b ? "yes" : "no")}</span>
        </label>
      ))}
      {value !== undefined && (
        <button
          type="button"
          className="anvil-pv-clear"
          lang={uiLocale}
          onClick={() => setAnswers([])}
          disabled={disabled}
        >
          {t("clear")}
        </button>
      )}
    </div>
  );
};

const preserveAnswerKey = (
  next: PreviewAnswer,
  previous?: AnswerWithOrigin,
): AnswerWithOrigin =>
  previous?.key === undefined ? next : { ...next, key: previous.key };

/** The default control for an item, by type. Handles `repeats` for non-choice types. */
export const DefaultControl = (props: PreviewItemProps) => {
  const { locale: uiLocale, t } = useUi();
  const labelId = use(PreviewLabelContext);
  const { item, answers, setAnswers, inputId, disabled } = props;
  if (item.type === "display" || item.type === "group") return null;
  if (item.type === "boolean" && !item.repeats)
    return <BooleanControl {...props} />;
  if (
    item.type === "choice" ||
    item.type === "open-choice" ||
    (item.type !== "quantity" && (item.answerOption?.length ?? 0) > 0)
  )
    return <ChoiceControl {...props} />;
  if (!item.repeats) {
    return (
      <SingleInput
        item={item}
        document={props.document}
        locale={props.locale}
        answer={answers[0]}
        inputId={inputId}
        disabled={disabled}
        onChange={(a) =>
          setAnswers(a ? [preserveAnswerKey(a, answers[0])] : [])
        }
      />
    );
  }
  // Always one empty row at the end; typing into it adds an answer.
  const rows: Array<PreviewAnswer | undefined> = [...answers, undefined];
  return (
    <div className="anvil-pv-repeats">
      {rows.map((answer: AnswerWithOrigin | undefined, i) => {
        const id = i === 0 ? inputId : `${inputId}-${i}`;
        const ordinalId = `${id}-ordinal`;
        const labelledBy = labelId ? `${labelId} ${ordinalId}` : ordinalId;
        const removeLabelId = `${id}-remove-label`;
        const change = (a: PreviewAnswer | undefined) => {
          const next = [...rows];
          next[i] = a && preserveAnswerKey(a, answer);
          setAnswers(next.filter((x): x is PreviewAnswer => x !== undefined));
        };
        return (
          <div key={i} className="anvil-pv-repeat">
            <span hidden id={ordinalId} lang={uiLocale}>
              {t("answerInstance", { number: i + 1 })}
            </span>
            <PreviewLabelContext value={labelledBy}>
              <PreviewRequiredContext value={i === 0 && item.required === true}>
                {item.type === "boolean" ?
                  <BooleanControl
                    {...props}
                    answers={answer ? [answer] : []}
                    inputId={id}
                    setAnswers={(values) => change(values[0])}
                  />
                : <SingleInput
                    item={item}
                    document={props.document}
                    locale={props.locale}
                    answer={answer}
                    inputId={id}
                    disabled={disabled}
                    onChange={change}
                  />
                }
              </PreviewRequiredContext>
            </PreviewLabelContext>
            {answer && (
              <button
                type="button"
                className="anvil-pv-clear"
                lang={uiLocale}
                aria-labelledby={`${removeLabelId} ${labelledBy}`}
                disabled={disabled}
                onClick={() => setAnswers(answers.filter((_, j) => j !== i))}
              >
                <span hidden id={removeLabelId} lang={uiLocale}>
                  {t("removeAnswer")}
                </span>
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};
