//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Small form controls used by the inspector. Exported so plugins can build
 * fields that look and behave like the built-in ones.
 */
import {
  type Attachment,
  type Coding,
  FHIR_PATTERNS,
  isObject,
  parseJsonForObjectEdit,
  preservesDecimal,
  type Quantity,
  type Reference,
  type ValidationIssue,
} from "@schmiedmayerlab/anvil-core";
import { Button as GroveButton } from "@schmiedmayerlab/grove-design-system/components/Button";
import { Checkbox as GroveCheckbox } from "@schmiedmayerlab/grove-design-system/components/Checkbox";
import { Input } from "@schmiedmayerlab/grove-design-system/components/Input";
import { Label } from "@schmiedmayerlab/grove-design-system/components/Label";
import { NativeSelect } from "@schmiedmayerlab/grove-design-system/components/NativeSelect";
import { SideLabel } from "@schmiedmayerlab/grove-design-system/components/SideLabel";
import { Textarea } from "@schmiedmayerlab/grove-design-system/components/Textarea";
import { Tooltip } from "@schmiedmayerlab/grove-design-system/components/Tooltip";
import { cn } from "@schmiedmayerlab/grove-design-system/utils/className";
import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type ComponentType,
  type ReactNode,
} from "react";
import { useSourceBacked } from "../store/context";

/** Grove text fields at the editor's density. */
const textFieldClassName =
  "min-w-0 px-2.5 py-1 aria-invalid:border-destructive";
const inputClassName = cn(textFieldClassName, "h-8");
const textareaClassName = cn(textFieldClassName, "min-h-9 resize-y");

const SEVERITY_ICON = {
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
} as const;

export const IssueMessages = ({
  issues,
}: {
  issues: readonly ValidationIssue[];
}) => {
  if (issues.length === 0) return null;
  return (
    <ul className="anvil-issue-messages">
      {issues.map((issue, i) => {
        const Icon = SEVERITY_ICON[issue.severity];
        return (
          <li key={i} className={`anvil-sev-${issue.severity}`}>
            <Icon size={13} aria-hidden />
            <span>{issue.message}</span>
          </li>
        );
      })}
    </ul>
  );
};

/** Why the text of an input was not accepted, announced and named by its `id` as the description. */
export const InputError = ({
  id,
  message,
}: {
  id?: string;
  message: string;
}) => (
  <div id={id} role="alert">
    <IssueMessages
      issues={[{ severity: "error", code: "input", message, path: "" }]}
    />
  </div>
);

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  /** Id of the input the label is for. */
  htmlFor?: string;
  issues?: readonly ValidationIssue[];
  /** Extra inline message, e.g. a format error. */
  error?: string;
  children: ReactNode;
  className?: string;
}

const NO_ISSUES: readonly ValidationIssue[] = [];

/** A labelled field with optional hint and validation messages. */
export const Field = ({
  label,
  hint,
  htmlFor,
  issues = NO_ISSUES,
  error,
  children,
  className,
}: FieldProps) => (
  <div className={cn("anvil-field", className)}>
    <Label
      className="text-muted-foreground text-xs leading-snug font-semibold"
      htmlFor={htmlFor}
    >
      {label}
    </Label>
    {children}
    {hint ?
      <div className="anvil-field-hint">{hint}</div>
    : null}
    {error && <InputError message={error} />}
    <IssueMessages issues={issues} />
  </div>
);

export interface TextInputProps {
  id?: string;
  value: string | undefined;
  /** Receives `undefined` when the input is cleared. */
  onChange: (value: string | undefined) => void;
  onBlur?: () => void;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
  monospace?: boolean;
  /** Regular expression the value must match; shows an inline error otherwise. */
  pattern?: RegExp;
  patternMessage?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Id of a `<datalist>` with suggestions (single-line inputs only). */
  list?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** Marks the value as invalid, for a check the field makes itself. */
  invalid?: boolean;
  /** The language and writing direction of the value, when it differs from the interface. */
  lang?: string;
  dir?: "ltr" | "rtl";
  className?: string;
}

export const TextInput = ({
  id,
  value,
  onChange,
  onBlur,
  placeholder,
  multiline,
  rows = 3,
  monospace,
  pattern,
  patternMessage,
  disabled,
  autoFocus,
  list,
  className,
  ...rest
}: TextInputProps) => {
  const invalid =
    pattern !== undefined &&
    value !== undefined &&
    value !== "" &&
    !pattern.test(value);
  const errorId = useId();
  const describedBy = cn(
    rest["aria-describedby"],
    invalid && patternMessage && errorId,
  );
  const common = {
    id,
    value: value ?? "",
    placeholder,
    disabled,
    autoFocus,
    onBlur,
    "aria-label": rest["aria-label"],
    "aria-describedby": describedBy || undefined,
    lang: rest.lang,
    dir: rest.dir,
    "aria-invalid": invalid || rest.invalid === true || undefined,
    className: cn(monospace && "anvil-mono", className),
    onChange: (event: { target: { value: string } }) =>
      onChange(event.target.value === "" ? undefined : event.target.value),
  };
  return (
    <>
      {multiline ?
        <Textarea
          rows={rows}
          {...common}
          className={cn(textareaClassName, common.className)}
        />
      : <Input
          type="text"
          list={list}
          {...common}
          className={cn(inputClassName, common.className)}
        />
      }
      {invalid && patternMessage && (
        <InputError id={errorId} message={patternMessage} />
      )}
    </>
  );
};

export interface NumberInputProps {
  id?: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  integer?: boolean;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  disabled?: boolean;
  "aria-label"?: string;
}

/** A number input that tolerates half-typed values like "-" or "1." without losing them. */
export const NumberInput = (props: NumberInputProps) => (
  <NumericInput {...props} />
);

const NumericInput = ({
  id,
  value,
  onChange,
  integer,
  min,
  max,
  step,
  placeholder,
  disabled,
  keepInvalidText,
  ...rest
}: NumberInputProps & { keepInvalidText?: boolean }) => {
  const [draft, setDraft] = useState(value === undefined ? "" : String(value));
  const [shown, setShown] = useState(value);
  // Adopt outside changes (undo, import) unless the draft already means the same number.
  if (value !== shown) {
    setShown(value);
    if (!(draft.trim() !== "" && Number(draft) === value))
      setDraft(value === undefined ? "" : String(value));
  }
  const parsed = draft.trim() === "" ? undefined : Number(draft);
  const rounded =
    parsed !== undefined &&
    Number.isFinite(parsed) &&
    !preservesDecimal(draft.trim(), parsed);
  const invalid =
    parsed !== undefined &&
    (!Number.isFinite(parsed) ||
      rounded ||
      (integer && !Number.isInteger(parsed)));
  const errorId = useId();
  const numberMessage =
    integer ? "Enter a whole number" : "Enter a finite number";
  return (
    <>
      <Input
        id={id}
        type={keepInvalidText ? "text" : "number"}
        inputMode={integer ? "numeric" : "decimal"}
        className={inputClassName}
        value={draft}
        min={min}
        max={max}
        step={step ?? (integer ? 1 : "any")}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={rest["aria-label"]}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? errorId : undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          const raw = event.target.value.trim();
          if (raw === "" && !event.target.validity.badInput)
            onChange(undefined);
          else {
            const n = Number(raw);
            if (preservesDecimal(raw, n) && (!integer || Number.isInteger(n)))
              onChange(n);
          }
        }}
      />
      {invalid && (
        <InputError
          id={errorId}
          message={
            rounded ?
              "This number would lose precision. Enter it in the full JSON panel."
            : numberMessage
          }
        />
      )}
    </>
  );
};

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  group?: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string> {
  id?: string;
  value: T | undefined;
  onChange: (value: T | undefined) => void;
  options: ReadonlyArray<SelectOption<T>>;
  /** Label of the empty choice. Omit to require a value. */
  emptyLabel?: string;
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
}

export const Select = <T extends string>({
  id,
  value,
  onChange,
  options,
  emptyLabel,
  disabled,
  className,
  ...rest
}: SelectProps<T>) => {
  const groups = new Map<string, Array<SelectOption<T>>>();
  for (const o of options) {
    const g = o.group ?? "";
    groups.set(g, [...(groups.get(g) ?? []), o]);
  }
  // Keep a value that is not among the options visible instead of silently showing another one.
  const unknown =
    value !== undefined && !options.some((o) => o.value === value);
  const renderOptions = (list: Array<SelectOption<T>>) =>
    list.map((o) => (
      <option key={o.value} value={o.value} disabled={o.disabled}>
        {o.label}
      </option>
    ));
  return (
    <NativeSelect
      id={id}
      className={cn("h-8 px-2 py-0", className)}
      value={value ?? ""}
      disabled={disabled}
      aria-label={rest["aria-label"]}
      onChange={(event) =>
        onChange(
          event.target.value === "" ? undefined : (event.target.value as T),
        )
      }
    >
      {(emptyLabel !== undefined || value === undefined) && (
        <option value="">{emptyLabel ?? "—"}</option>
      )}
      {unknown && <option value={value}>{value}</option>}
      {[...groups].map(([group, list]) =>
        group ?
          <optgroup key={group} label={group}>
            {renderOptions(list)}
          </optgroup>
        : renderOptions(list),
      )}
    </NativeSelect>
  );
};

export interface CheckboxProps {
  checked: boolean | undefined;
  /** Receives `true`, or `undefined` when unchecked (FHIR booleans default to false). */
  onChange: (value: true | undefined) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export const Checkbox = ({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: CheckboxProps) => {
  return (
    <SideLabel
      center={false}
      label={
        <span className="flex flex-col gap-1 leading-snug">
          {label}
          {hint ?
            <span className="anvil-field-hint">{hint}</span>
          : null}
        </span>
      }
    >
      <GroveCheckbox
        checked={checked === true}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true ? true : undefined)}
      />
    </SideLabel>
  );
};

/** true / false / unset, for booleans where "false" and "absent" differ. */
export const BooleanSelect = ({
  id,
  value,
  onChange,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: boolean | undefined;
  onChange: (value: boolean | undefined) => void;
  "aria-label"?: string;
}) => (
  <Select
    id={id}
    aria-label={ariaLabel}
    value={value === undefined ? undefined : String(value)}
    emptyLabel="(not set)"
    options={[
      { value: "true", label: "true" },
      { value: "false", label: "false" },
    ]}
    onChange={(v) => onChange(v === undefined ? undefined : v === "true")}
  />
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: ComponentType<{ size?: number }>;
  variant?: "default" | "primary" | "ghost" | "danger";
  size?: "sm" | "md";
}

const buttonVariants = {
  default: "outlineBg",
  primary: "default",
  ghost: "ghost",
  danger: "ghost",
} as const;

const dangerClassName = "hover:bg-destructive/10 hover:text-destructive";

export const Button = ({
  icon: Icon,
  variant = "default",
  size = "md",
  className,
  children,
  ...rest
}: ButtonProps) => (
  <GroveButton
    variant={buttonVariants[variant]}
    size={size === "sm" ? "xs" : "sm"}
    className={cn(
      "font-medium",
      size === "sm" && "h-7 px-2.5 text-[13px]",
      variant === "danger" && dangerClassName,
      className,
    )}
    {...rest}
  >
    {Icon && <Icon size={size === "sm" ? 14 : 16} />}
    {children ?
      <span>{children}</span>
    : null}
  </GroveButton>
);

/**
 * A square button with only an icon; `label` becomes its accessible name and tooltip.
 * `tooltip` replaces the tooltip text, for example to say why the button is disabled;
 * on a disabled button it also describes the button to assistive technology.
 */
export const IconButton = ({
  icon: Icon,
  label,
  tooltip = label,
  className,
  variant = "ghost",
  disabled,
  ...rest
}: Omit<ButtonProps, "icon" | "children" | "size"> & {
  icon: ComponentType<{ size?: number }>;
  label: string;
  tooltip?: string;
}) => {
  const descriptionId = useId();
  // A disabled button cannot show its tooltip on focus, so the reason also becomes its description.
  const describesReason = disabled === true && tooltip !== label;
  const button = (
    <GroveButton
      aria-label={label}
      aria-describedby={describesReason ? descriptionId : undefined}
      variant={buttonVariants[variant]}
      size="xs"
      className={cn(
        "size-7 flex-none px-0",
        variant === "danger" && dangerClassName,
        className,
      )}
      disabled={disabled}
      {...rest}
    >
      <Icon size={15} />
      {describesReason && (
        <span id={descriptionId} className="sr-only">
          {tooltip}
        </span>
      )}
    </GroveButton>
  );
  return (
    <Tooltip tooltip={tooltip} delayDuration={400}>
      {/* A disabled button receives no pointer events, so a wrapper shows its tooltip. */}
      {disabled ?
        <span className="inline-flex">{button}</span>
      : button}
    </Tooltip>
  );
};

export const CodingInput = ({
  value,
  onChange,
  compact,
}: {
  value: Coding | undefined;
  onChange: (value: Coding | undefined, member: string) => void;
  compact?: boolean;
}) => {
  const set = (key: "system" | "code" | "display", v: string | undefined) => {
    const next: Coding = { ...value };
    if (v === undefined) Reflect.deleteProperty(next, key);
    else next[key] = v;
    onChange(Object.keys(next).length ? next : undefined, key);
  };
  return (
    <div className={cn("anvil-coding", compact && "anvil-coding-compact")}>
      <TextInput
        aria-label="Code"
        placeholder="code"
        value={value?.code}
        onChange={(v) => set("code", v)}
        pattern={FHIR_PATTERNS.code}
      />
      <TextInput
        aria-label="Display"
        placeholder="display"
        value={value?.display}
        onChange={(v) => set("display", v)}
      />
      <TextInput
        aria-label="System"
        placeholder="system (URI)"
        value={value?.system}
        onChange={(v) => set("system", v)}
        className="anvil-coding-system"
      />
    </div>
  );
};

const QuantityInput = ({
  value,
  onChange,
}: {
  value: Quantity | undefined;
  onChange: (v: Quantity | undefined, member: string) => void;
}) => {
  const set = <K extends "value" | "unit" | "system" | "code">(
    key: K,
    v: Quantity[K] | undefined,
  ) => {
    const next: Quantity = { ...value };
    if (v === undefined) Reflect.deleteProperty(next, key);
    else next[key] = v;
    onChange(Object.keys(next).length ? next : undefined, key);
  };
  return (
    <div className="anvil-coding">
      <NumericInput
        keepInvalidText
        aria-label="Value"
        placeholder="value"
        value={value?.value}
        onChange={(v) => set("value", v)}
      />
      <TextInput
        aria-label="Unit"
        placeholder="unit"
        value={value?.unit}
        onChange={(v) => set("unit", v)}
      />
      <TextInput
        aria-label="Unit code"
        placeholder="UCUM code"
        value={value?.code}
        onChange={(v) => set("code", v)}
      />
    </div>
  );
};

const ReferenceInput = ({
  value,
  onChange,
}: {
  value: Reference | undefined;
  onChange: (v: Reference | undefined, member: string) => void;
}) => {
  const set = (key: "reference" | "display", v: string | undefined) => {
    const next: Reference = { ...value };
    if (v === undefined) Reflect.deleteProperty(next, key);
    else next[key] = v;
    onChange(Object.keys(next).length ? next : undefined, key);
  };
  return (
    <div className="anvil-coding">
      <TextInput
        aria-label="Reference"
        placeholder="Patient/123"
        value={value?.reference}
        onChange={(v) => set("reference", v)}
      />
      <TextInput
        aria-label="Display"
        placeholder="display"
        value={value?.display}
        onChange={(v) => set("display", v)}
      />
    </div>
  );
};

const AttachmentInput = ({
  value,
  onChange,
}: {
  value: Attachment | undefined;
  onChange: (v: Attachment | undefined, member: string) => void;
}) => {
  const set = (key: "contentType" | "url" | "title", v: string | undefined) => {
    const next: Attachment = { ...value };
    if (v === undefined) Reflect.deleteProperty(next, key);
    else next[key] = v;
    onChange(Object.keys(next).length ? next : undefined, key);
  };
  return (
    <div className="anvil-coding">
      <TextInput
        aria-label="Content type"
        placeholder="content type"
        value={value?.contentType}
        onChange={(v) => set("contentType", v)}
      />
      <TextInput
        aria-label="URL"
        placeholder="url"
        value={value?.url}
        onChange={(v) => set("url", v)}
      />
      <TextInput
        aria-label="Title"
        placeholder="title"
        value={value?.title}
        onChange={(v) => set("title", v)}
      />
    </div>
  );
};

const PRIMITIVE_PATTERNS: Record<
  string,
  { pattern: RegExp; message: string; placeholder: string }
> = {
  Date: {
    pattern: FHIR_PATTERNS.date,
    message: "Use YYYY, YYYY-MM or YYYY-MM-DD",
    placeholder: "YYYY-MM-DD",
  },
  DateTime: {
    pattern: FHIR_PATTERNS.dateTime,
    message: "Use YYYY-MM-DD or YYYY-MM-DDThh:mm:ss+zz:zz",
    placeholder: "YYYY-MM-DDThh:mm:ss+00:00",
  },
  Time: {
    pattern: FHIR_PATTERNS.time,
    message: "Use hh:mm:ss",
    placeholder: "hh:mm:ss",
  },
  Code: {
    pattern: FHIR_PATTERNS.code,
    message: "Codes cannot contain leading, trailing or repeated spaces",
    placeholder: "code",
  },
};

export interface ValueInputProps {
  /** A `value[x]` suffix, e.g. "Integer" or "Coding". */
  type: string;
  value: unknown;
  onChange: (value: unknown, editedMember?: string) => void;
  "aria-label"?: string;
}

/** Apply a compound input's named edit to the current draft member. */
export const applyValueEdit = (
  target: Record<string, unknown>,
  key: string,
  value: unknown,
  member?: string,
): void => {
  const current = target[key];
  if (member === undefined || !isObject(current)) {
    if (value === undefined) Reflect.deleteProperty(target, key);
    else target[key] = value;
    return;
  }
  const next = isObject(value) ? value[member] : undefined;
  if (next === undefined) Reflect.deleteProperty(current, member);
  else current[member] = next;
  if (Object.keys(current).length === 0) Reflect.deleteProperty(target, key);
};

/** An input for any FHIR value type that appears in `value[x]` / `answer[x]` / `initial[x]`. */
export const ValueInput = ({
  type,
  value,
  onChange,
  "aria-label": ariaLabel,
}: ValueInputProps) => {
  switch (type) {
    case "Boolean":
      return (
        <BooleanSelect
          aria-label={ariaLabel}
          value={value as boolean | undefined}
          onChange={onChange}
        />
      );
    case "Integer":
    case "PositiveInt":
    case "UnsignedInt":
      return (
        <NumberInput
          aria-label={ariaLabel}
          integer
          value={value as number | undefined}
          onChange={onChange}
        />
      );
    case "Decimal":
      return (
        <NumberInput
          aria-label={ariaLabel}
          value={value as number | undefined}
          onChange={onChange}
        />
      );
    case "Coding":
      return (
        <CodingInput value={value as Coding | undefined} onChange={onChange} />
      );
    case "Quantity":
      return (
        <QuantityInput
          value={value as Quantity | undefined}
          onChange={onChange}
        />
      );
    case "Reference":
      return (
        <ReferenceInput
          value={value as Reference | undefined}
          onChange={onChange}
        />
      );
    case "Attachment":
      return (
        <AttachmentInput
          value={value as Attachment | undefined}
          onChange={onChange}
        />
      );
    case "Markdown":
      return (
        <TextInput
          aria-label={ariaLabel}
          multiline
          value={value as string | undefined}
          onChange={onChange}
        />
      );
    default: {
      if (typeof value === "object" && value !== null)
        return (
          <JsonValueInput
            aria-label={ariaLabel}
            value={value}
            onChange={onChange}
          />
        );
      const p = PRIMITIVE_PATTERNS[type];
      return (
        <TextInput
          aria-label={ariaLabel}
          value={value as string | undefined}
          onChange={onChange}
          pattern={p?.pattern}
          patternMessage={p?.message}
          placeholder={p?.placeholder}
        />
      );
    }
  }
};

export interface JsonValueInputProps {
  id?: string;
  "aria-label"?: string;
  value: unknown;
  /** Applies the parsed value. When it throws, the input shows the message of the error. */
  onChange: (value: unknown) => void;
  rows?: number;
}

/** Edit an arbitrary JSON value as text; applies when the text parses. */
export const JsonValueInput = (props: JsonValueInputProps) => {
  const sourceBacked = useSourceBacked();
  return sourceBacked ?
      <p className="anvil-field-hint">
        Edit this value in the full JSON panel to preserve its source text.
      </p>
    : <ObjectJsonInput {...props} />;
};

const ObjectJsonInput = ({
  id,
  value,
  onChange,
  rows = 4,
  "aria-label": ariaLabel,
}: JsonValueInputProps) => {
  const errorId = useId();
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [error, setError] = useState<string>();
  const [shown, setShown] = useState(value);
  // Adopt outside changes unless the text already says the same thing (keeps the user's formatting).
  if (value !== shown) {
    setShown(value);
    let same = false;
    try {
      same =
        JSON.stringify(parseJsonForObjectEdit(text)) === JSON.stringify(value);
    } catch {
      // an unparsable draft is replaced by the new outside value
    }
    if (!same) {
      setText(JSON.stringify(value, null, 2));
      setError(undefined);
    }
  }
  return (
    <>
      <Textarea
        id={id}
        aria-label={ariaLabel}
        className={cn(textareaClassName, "anvil-mono")}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        rows={rows}
        value={text}
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          try {
            const parsed = parseJsonForObjectEdit(event.target.value);
            onChange(parsed);
            setError(undefined);
          } catch (err) {
            setError((err instanceof Error && err.message) || "Invalid JSON");
          }
        }}
      />
      {error && <InputError id={errorId} message={error} />}
    </>
  );
};
