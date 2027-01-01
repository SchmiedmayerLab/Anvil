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
  isObject,
  isValidPreviewTemporalValue,
  type ItemData,
  objectsOf,
  type PreviewAnswer,
  resolveValueSet,
  valuesEqual,
  valueSetCodings,
  STANDARD_EXTENSIONS,
} from "@schmiedmayerlab/anvil-core";
import { Button } from "@schmiedmayerlab/grove-design-system/components/Button";
import { CheckboxGroup } from "@schmiedmayerlab/grove-design-system/components/CheckboxGroup";
import { Input } from "@schmiedmayerlab/grove-design-system/components/Input";
import { NativeSelect } from "@schmiedmayerlab/grove-design-system/components/NativeSelect";
import { RadioGroup } from "@schmiedmayerlab/grove-design-system/components/RadioGroup";
import { Textarea } from "@schmiedmayerlab/grove-design-system/components/Textarea";
import { X } from "lucide-react";
import { createContext, use } from "react";
import { type PreviewItemProps } from "../plugins/types";
import { uiText, useUi, type UiText } from "../ui/locale";
import { Autocomplete, type OptionEntry } from "./Autocomplete";
import {
  codingText,
  controlDirection,
  previewLocale,
  previewText,
  valueSetReader,
} from "./language";
import { QuantityInput } from "./QuantityInput";

export type { OptionEntry } from "./Autocomplete";

/** Inputs for numbers, dates and units, which need less than the full width. */
const narrow = "max-w-55";

export const PreviewLabelContext = createContext<string | undefined>(undefined);
/** Whether the control in context answers a required question; only the first row of a repeat is. */
export const PreviewRequiredContext = createContext(false);
const useRequired = () => use(PreviewRequiredContext) || undefined;

/** The language the reader asked for, also when it is the questionnaire's own. */
export const PreviewReaderContext = createContext<Intl.Locale | undefined>(
  undefined,
);

/**
 * The answer options of an item as selectable entries. Without options, the codes of
 * the value set its answerValueSet points at, when that is contained in `document`.
 */
export const optionEntries = (
  item: ItemData,
  document?: EditorDocument,
  locale?: Intl.Locale,
  t: UiText = uiText("en").t,
  requested: Intl.Locale | undefined = locale,
): OptionEntry[] => {
  if (!item.answerOption?.length && document) {
    const valueSet = resolveValueSet(document.root, item.answerValueSet);
    if (valueSet) {
      // A value set in a language of its own is read in the language the reader asked for, also
      // when that is the questionnaire's own, whose texts are then read as written. Without one,
      // it is read like the questionnaire.
      const reader =
        previewLocale(valueSet.language) ?
          valueSetReader(valueSet.language, document.root.language, requested)
        : locale;
      return valueSetCodings(valueSet).map((coding, i) => ({
        key: `vs${i}`,
        label:
          codingText(coding, reader) ??
          coding.code ??
          t("option", { number: i + 1 }),
        answer: { type: "Coding", value: coding },
      }));
    }
  }
  const entries = (item.answerOption ?? []).flatMap((o, i) => {
    const v = getChoice(o, "value");
    if (!v) return [];
    // Respondents see the display text; codes are for the editor.
    const coding = v.type === "Coding" ? (v.value as Coding) : undefined;
    let label: string | undefined;
    // An imported code need not be a string.
    if (coding) label = codingText(coding, locale) ?? textOf(coding.code);
    else if (v.type === "String")
      label = previewText(v.value, o._valueString, locale);
    else if (v.type === "Reference" && isObject(v.value)) {
      // A blank display shows what the reference points at.
      const display = previewText(v.value.display, v.value._display, locale);
      label = display?.trim() ? display : referenceTarget(v.value);
    } else label = formatValue(v.type, v.value);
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
            ({ url }) => url === STANDARD_EXTENSIONS.optionExclusive,
          )?.valueBoolean === true,
      },
    ];
  });
  return referencesApart(entries, t);
};

/** A label as a page shows it, where surrounding and repeated white space has no length. */
const shownAs = (label: string) => label.replaceAll(/\s+/g, " ").trim();

/**
 * Tells apart references whose labels read the same as another option's: first by their target,
 * then an identifier by its value and system, and where that still reads the same by their number.
 * Other options keep their labels.
 */
const referencesApart = (entries: OptionEntry[], t: UiText): OptionEntry[] => {
  const counted = (labels: readonly string[]) => {
    const counts = new Map<string, number>();
    for (const label of labels)
      counts.set(shownAs(label), (counts.get(shownAs(label)) ?? 0) + 1);
    return (label: string) => (counts.get(shownAs(label)) ?? 0) > 1;
  };
  const reference = ({ answer: { type, value } }: OptionEntry) =>
    type === "Reference" && isObject(value) ? value : undefined;
  const qualified = (label: string, qualifier: string | undefined) =>
    qualifier && shownAs(qualifier) !== shownAs(label) ?
      `${label} (${qualifier})`
    : label;
  const authored = entries.map(({ label }) => label);
  const repeated = counted(authored);
  const byTarget = entries.map((entry, i) => {
    const value = reference(entry);
    return value && repeated(entry.label) ?
        qualified(entry.label, referenceTarget(value))
      : (authored[i] ?? entry.label);
  });
  const stillRepeated = counted(byTarget);
  const bySystem = entries.map((entry, i) => {
    const label = byTarget[i] ?? entry.label;
    const value = reference(entry);
    const { system, value: number } =
      value && isObject(value.identifier) ? value.identifier : {};
    const [text, space] = [textOf(number), textOf(system)];
    if (!value || !stillRepeated(label) || textOf(value.reference))
      return label;
    if (!text || !space) return label;
    // The value is left out where the label already is the value.
    const shownValue = shownAs(entry.label) === shownAs(text) ? [] : [text];
    return qualified(entry.label, [...shownValue, space].join(", "));
  });
  const lastRepeated = counted(bySystem);
  const used = new Set([...authored, ...byTarget, ...bySystem].map(shownAs));
  return entries.map((entry, i) => {
    const label = bySystem[i] ?? entry.label;
    if (!reference(entry) || !lastRepeated(label))
      return label === entry.label ? entry : { ...entry, label };
    // Named by its own number, and counted on where another label reads the same.
    const named = `${label} (${t("option", { number: i + 1 })})`;
    let text = named;
    let count = 1;
    while (used.has(shownAs(text))) {
      count += 1;
      text = `${named} ${count}`;
    }
    used.add(shownAs(text));
    return { ...entry, label: text };
  });
};

/** A text that is not blank. */
const textOf = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/** The target of a reference: its reference, or else the value of its identifier. */
const referenceTarget = (value: Record<string, unknown>) => {
  const { reference, identifier } = value;
  const number = isObject(identifier) ? identifier.value : undefined;
  return [reference, number].find(
    (text): text is string => typeof text === "string" && text.trim() !== "",
  );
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
  const entries = optionEntries(
    item,
    document,
    locale,
    t,
    use(PreviewReaderContext),
  );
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
        <NativeSelect
          id={inputId}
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
        </NativeSelect>
      );
    }
  } else {
    const kind = effective === "checkbox" || multiple ? "checkbox" : "radio";
    const direction = orientation === "horizontal" ? "row" : "column";
    const options = entries.map((entry) => ({
      value: entry.key,
      label: entry.label,
      disabled,
    }));
    control =
      kind === "radio" ?
        <RadioGroup
          id={inputId}
          name={inputId}
          dir={controlDirection({ locale, document })}
          direction={direction}
          aria-labelledby={labelledBy}
          aria-required={required}
          disabled={disabled}
          options={options}
          value={entries.find(isSelected)?.key ?? ""}
          onChange={(key) => {
            const entry = entries.find((x) => x.key === key);
            if (entry) toggle(entry, true);
          }}
        />
      : <CheckboxGroup
          id={inputId}
          direction={direction}
          aria-labelledby={labelledBy}
          options={options}
          value={entries.filter(isSelected).map((entry) => entry.key)}
          onChange={(keys) => {
            // One box changes at a time; toggling it keeps the order of the other answers.
            const entry = entries.find(
              (x) => keys.includes(x.key) !== isSelected(x),
            );
            if (entry) toggle(entry, keys.includes(entry.key));
          }}
        />;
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
        <Input
          className="mt-1"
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

/** The hint under a typed date or time: FHIR allows partial dates and seconds, which pickers do not. */
const FORMAT_HINT = {
  Date: "previewDateFormat",
  Time: "previewTimeFormat",
  DateTime: "previewDateTimeFormat",
} as const;

const TemporalInput = ({
  type,
  value,
  onChange,
  inputId,
  disabled,
}: {
  type: "Date" | "Time" | "DateTime";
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
      <Input
        id={inputId}
        aria-labelledby={labelledBy}
        aria-required={required}
        disabled={disabled}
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
        {t(FORMAT_HINT[type])}
        {invalid && <> {t("previewInvalidTemporal")}</>}
      </div>
    </div>
  );
};

const TEMPORAL_TYPES = {
  date: "Date",
  dateTime: "DateTime",
  time: "Time",
} as const;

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
        <Input
          {...field}
          className={narrow}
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
    case "dateTime":
    case "time": {
      const type = TEMPORAL_TYPES[item.type];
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
        <Textarea
          {...field}
          rows={3}
          maxLength={item.maxLength}
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("String")(event.target.value)}
        />
      );
    case "url":
      return (
        <Input
          {...field}
          type="url"
          value={typeof v === "string" ? v : ""}
          onChange={(event) => text("Uri")(event.target.value)}
        />
      );
    case "reference":
      return (
        <Input
          {...field}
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
        <Input
          {...field}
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
        <Input
          {...field}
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
  document,
  locale,
}: PreviewItemProps) => {
  const { locale: uiLocale, t } = useUi();
  const labelledBy = use(PreviewLabelContext);
  const value = answers[0]?.value;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <RadioGroup
        id={inputId}
        name={inputId}
        dir={controlDirection({ locale, document })}
        direction="row"
        aria-labelledby={labelledBy}
        aria-required={useRequired()}
        disabled={disabled}
        options={[true, false].map((b) => ({
          value: String(b),
          label: <span lang={uiLocale}>{t(b ? "yes" : "no")}</span>,
        }))}
        value={typeof value === "boolean" ? String(value) : ""}
        onChange={(v) => setAnswers([{ type: "Boolean", value: v === "true" }])}
      />
      {value !== undefined && (
        <Button
          variant="ghost"
          size="xs"
          className="text-muted-foreground"
          lang={uiLocale}
          onClick={() => setAnswers([])}
          disabled={disabled}
        >
          {t("clear")}
        </Button>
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
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground"
                lang={uiLocale}
                aria-labelledby={`${removeLabelId} ${labelledBy}`}
                disabled={disabled}
                onClick={() => setAnswers(answers.filter((_, j) => j !== i))}
              >
                <span hidden id={removeLabelId} lang={uiLocale}>
                  {t("removeAnswer")}
                </span>
                <X size={14} aria-hidden="true" />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
};
