//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Escape hatches: a generic editor for any extension no dedicated field
 * handles, and a JSON editor for the selected element.
 */
import {
  choiceKeys,
  defaultValueFor,
  describeItemShapeProblem,
  describeShapeProblem,
  type Element,
  type Extension,
  FHIR_PATTERNS,
  findItem,
  isKnownSuffix,
  isObject,
  issueIsAt,
  objectsOf,
  type UpdateOptions,
} from "@schmiedmayerlab/anvil-core";
import type { Draft } from "immer";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useEditor, useItemIssues } from "../../store/context";
import {
  Button,
  Field,
  IconButton,
  IssueMessages,
  JsonValueInput,
  Select,
  TextInput,
  ValueInput,
  applyValueEdit,
} from "../../ui/controls";
import {
  type ItemFieldProps,
  type QuestionnaireFieldProps,
  type Registry,
} from "../types";

/** Value types the generic editor can show as a form input instead of JSON. */
const SIMPLE_TYPES = [
  "Boolean",
  "Integer",
  "Decimal",
  "String",
  "Code",
  "Uri",
  "Url",
  "Canonical",
  "Markdown",
  "Date",
  "DateTime",
  "Time",
  "Coding",
  "Quantity",
  "Reference",
];

const ADDABLE_TYPES = [
  ...SIMPLE_TYPES,
  "CodeableConcept",
  "Expression",
  "(nested extensions)",
];

interface ExtensionListProps {
  element: Element;
  target: "item" | "questionnaire";
  registry: Registry;
  issuesFor: string | null;
  coalescePrefix: string;
  update: (
    recipe: (draft: Draft<Element>) => void,
    options?: UpdateOptions,
  ) => void;
}

const ExtensionList = ({
  element,
  target,
  registry,
  issuesFor,
  coalescePrefix,
  update,
}: ExtensionListProps) => {
  const managed = registry.managedExtensionUrls(target);
  const all = Array.isArray(element.extension) ? element.extension : [];
  const issues = useItemIssues(issuesFor, "extension");
  const [adding, setAdding] = useState(false);
  const visible = all
    .map((ext, index) => ({ ext, index }))
    // Imported JSON can hold entries that are not extensions; they stay as they are.
    .filter(({ ext }) => isObject(ext) && !managed.has(ext.url));
  const hiddenCount = objectsOf(all).length - visible.length;
  const hiddenText =
    hiddenCount === 1 ?
      "1 more extension is"
    : `${hiddenCount} more extensions are`;

  return (
    <Field
      label="Other extensions"
      hint={
        hiddenCount > 0 ?
          `${hiddenText} edited by the fields above.`
        : undefined
      }
    >
      {visible.length === 0 && !adding && (
        <div className="anvil-muted">None</div>
      )}
      <ul className="anvil-extension-list">
        {visible.map(({ ext, index }) => (
          <ExtensionCard
            key={index}
            flashPath={`${coalescePrefix}/extension[${index}]`}
            ext={ext}
            registry={registry}
            issues={issues.filter((i) => issueIsAt(i, `extension[${index}]`))}
            onChange={(next, coalesce) =>
              update(
                (d) => {
                  if (d.extension) d.extension[index] = next;
                },
                coalesce ?
                  { coalesce: `${coalescePrefix}:ext:${index}` }
                : undefined,
              )
            }
            onValueChange={(key, value, member) =>
              update(
                (d) => {
                  const entry = d.extension?.[index];
                  if (entry) applyValueEdit(entry, key, value, member);
                },
                { coalesce: `${coalescePrefix}:ext:${index}` },
              )
            }
            onRemove={() =>
              update((d) => {
                if (!d.extension) return;
                d.extension.splice(index, 1);
                if (d.extension.length === 0) delete d.extension;
              })
            }
          />
        ))}
      </ul>
      {adding ?
        <AddExtensionForm
          target={target}
          registry={registry}
          existing={new Set(objectsOf<Extension>(all).map(({ url }) => url))}
          onCancel={() => setAdding(false)}
          onAdd={(ext) => {
            update((d) => {
              d.extension ??= [];
              d.extension.push(ext);
            });
            setAdding(false);
          }}
        />
      : <div>
          <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>
            Add extension
          </Button>
        </div>
      }
    </Field>
  );
};

const TEXT_EXTENSION_TYPES = new Set([
  "Base64Binary",
  "Canonical",
  "Code",
  "Date",
  "DateTime",
  "Id",
  "Instant",
  "Markdown",
  "Oid",
  "String",
  "Time",
  "Uri",
  "Url",
  "Uuid",
]);

const extensionValueProblem = (
  type: string,
  value: unknown,
  path: string,
): string | undefined => {
  if (TEXT_EXTENSION_TYPES.has(type)) {
    return typeof value === "string" ? undefined : `${path} must be a string`;
  }
  if (type === "Boolean") {
    return typeof value === "boolean" ? undefined : `${path} must be a boolean`;
  }
  if (type === "Decimal") {
    return typeof value === "number" ? undefined : `${path} must be a number`;
  }
  if (["Integer", "PositiveInt", "UnsignedInt"].includes(type)) {
    return Number.isInteger(value) ? undefined : (
        `${path} must be a whole number`
      );
  }
  if (!isObject(value)) return `${path} must be a JSON object`;
  if (
    type === "CodeableConcept" &&
    value.coding !== undefined &&
    (!Array.isArray(value.coding) ||
      value.coding.some((coding: unknown) => !isObject(coding)))
  ) {
    return `${path}.coding must be an array of objects`;
  }
  return undefined;
};

/** Check the shape required by the editor while allowing incomplete draft values. */
const extensionShapeProblem = (
  value: unknown,
  path = "Extension",
): string | undefined => {
  if (!isObject(value)) return `${path} must be a JSON object`;
  if (
    typeof value.url !== "string" ||
    !value.url ||
    !FHIR_PATTERNS.uri.test(value.url)
  )
    return `${path}.url must be a URI`;
  const keys = choiceKeys(value, "value");
  if (keys.length > 1 || (keys.length > 0 && value.extension !== undefined))
    return `${path} must have a single value[x] or nested extensions`;
  const [key] = keys;
  if (key)
    return extensionValueProblem(key.slice(5), value[key], `${path}.${key}`);
  if (value.extension === undefined) return undefined;
  if (!Array.isArray(value.extension))
    return `${path}.extension must be an array`;
  for (const [index, extension] of value.extension.entries()) {
    const problem = extensionShapeProblem(
      extension,
      `${path}.extension[${index}]`,
    );
    if (problem) return problem;
  }
  return undefined;
};

const ExtensionCard = ({
  ext,
  registry,
  issues,
  onChange,
  onValueChange,
  onRemove,
  flashPath,
}: {
  /** Marks the card for the undo / redo highlight. */
  flashPath?: string;
  ext: Extension;
  registry: Registry;
  issues: ReturnType<typeof useItemIssues>;
  onChange: (ext: Extension, coalesce?: boolean) => void;
  onValueChange: (key: string, value: unknown, member?: string) => void;
  onRemove: () => void;
}) => {
  const def = registry.extensions.get(ext.url);
  const valueKeys = choiceKeys(ext, "value");
  const otherKeys = Object.keys(ext).filter(
    (k) => k !== "url" && !valueKeys.includes(k),
  );
  const [valueKey] = valueKeys;
  const type = valueKey?.slice(5);
  const simple =
    valueKeys.length === 1 &&
    otherKeys.length === 0 &&
    type !== undefined &&
    SIMPLE_TYPES.includes(type);
  return (
    <li className="anvil-extension" data-flash-path={flashPath}>
      <div className="anvil-extension-head">
        <div className="anvil-extension-title">
          {def && <strong>{def.label}</strong>}
          <code title={ext.url}>{ext.url || "(no url)"}</code>
        </div>
        <IconButton icon={Trash2} label="Remove extension" onClick={onRemove} />
      </div>
      {simple && valueKey && type ?
        <div className="anvil-extension-value">
          <span className="anvil-type-tag">{type}</span>
          <ValueInput
            aria-label={def?.label ?? ext.url}
            type={type}
            value={ext[valueKey]}
            onChange={(v, member) => onValueChange(valueKey, v, member)}
          />
        </div>
      : <JsonValueInput
          value={ext}
          onChange={(v) => {
            const problem = extensionShapeProblem(v);
            if (problem) throw new TypeError(problem);
            onChange(v as Extension, true);
          }}
          rows={5}
        />
      }
      <IssueMessages issues={issues} />
    </li>
  );
};

const AddExtensionForm = ({
  target,
  registry,
  existing,
  onAdd,
  onCancel,
}: {
  target: "item" | "questionnaire";
  registry: Registry;
  existing: Set<string>;
  onAdd: (ext: Extension) => void;
  onCancel: () => void;
}) => {
  const [url, setUrl] = useState<string>();
  const known = useMemo(
    () =>
      [...registry.extensions.values()].filter(
        (d) => !d.context || d.context.includes(target),
      ),
    [registry, target],
  );
  const def = url ? registry.extensions.get(url) : undefined;
  const [type, setType] = useState<string>();
  const effectiveType = type ?? def?.valueType ?? "String";
  const validUrl = !!url && FHIR_PATTERNS.uri.test(url);
  return (
    <div className="anvil-add-extension">
      <TextInput
        aria-label="Extension URL"
        placeholder="Extension URL"
        monospace
        value={url}
        onChange={setUrl}
        autoFocus
      />
      {known.length > 0 && (
        <Select
          aria-label="Known extensions"
          value={def ? def.url : undefined}
          emptyLabel="…or pick a known extension"
          options={known.map((d) => ({
            value: d.url,
            label: `${d.label}${existing.has(d.url) ? " (already added)" : ""}`,
          }))}
          onChange={(v) => {
            setUrl(v);
            setType(undefined);
          }}
        />
      )}
      <div className="anvil-row">
        <Select
          aria-label="Value type"
          value={effectiveType}
          options={ADDABLE_TYPES.map((t) => ({
            value: t,
            label: t === "(nested extensions)" ? t : `value${t}`,
          }))}
          onChange={(v) => v && setType(v)}
        />
        <Button
          variant="primary"
          size="sm"
          disabled={!validUrl}
          onClick={() => {
            if (!url) return;
            if (effectiveType === "(nested extensions)")
              onAdd({ url, extension: [] });
            else
              onAdd({
                url,
                [`value${effectiveType}`]: initialFor(effectiveType),
              });
          }}
        >
          Add
        </Button>
        <Button size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
};

const initialFor = (type: string): unknown => {
  if (type === "CodeableConcept") return { coding: [{ system: "", code: "" }] };
  if (type === "Expression")
    return { language: "text/fhirpath", expression: "" };
  if (!isKnownSuffix(type)) return "";
  return defaultValueFor(type);
};

export const ItemExtensionsField = ({
  item,
  uid,
  registry,
  update,
}: ItemFieldProps) => (
  <ExtensionList
    element={item}
    target="item"
    registry={registry}
    issuesFor={uid}
    coalescePrefix={uid}
    update={update}
  />
);

export const QuestionnaireExtensionsField = ({
  data,
  registry,
  update,
}: QuestionnaireFieldProps) => (
  <ExtensionList
    element={data}
    target="questionnaire"
    registry={registry}
    issuesFor={null}
    coalescePrefix="root"
    update={update}
  />
);

export const ItemJsonField = ({ item, uid }: ItemFieldProps) => {
  const { store } = useEditor();
  const [error, setError] = useState<string>();
  return (
    <Field
      label="Item JSON"
      hint="Every element of this item except its nested items. Edits apply as soon as the JSON is valid."
    >
      <JsonValueInput
        value={item}
        rows={12}
        onChange={(v) => {
          if (!isObject(v)) {
            setError("The item must be a JSON object");
            return;
          }
          if ("item" in v) {
            setError("Edit nested items in the outline, not here");
            return;
          }
          const problem = describeItemShapeProblem(v, "item", false);
          if (problem) {
            setError(problem);
            return;
          }
          setError(undefined);
          store.update(
            (doc) => {
              const loc = findItem(doc, uid);
              if (loc) loc.item.data = v as typeof loc.item.data;
            },
            { coalesce: `${uid}:json` },
          );
        }}
      />
      {error && (
        <IssueMessages
          issues={[
            { severity: "error", code: "input", message: error, path: "" },
          ]}
        />
      )}
    </Field>
  );
};

export const QuestionnaireJsonField = ({ data }: QuestionnaireFieldProps) => {
  const { store } = useEditor();
  const [error, setError] = useState<string>();
  return (
    <Field
      label="Questionnaire JSON"
      hint="Every element except the items. Edits apply as soon as the JSON is valid."
    >
      <JsonValueInput
        value={data}
        rows={14}
        onChange={(v) => {
          if (!isObject(v)) {
            setError("The questionnaire must be a JSON object");
            return;
          }
          if ("item" in v) {
            setError("Edit items in the outline, not here");
            return;
          }
          if (v.resourceType !== "Questionnaire") {
            setError('resourceType must stay "Questionnaire"');
            return;
          }
          const problem = describeShapeProblem(v, "Questionnaire", false);
          if (problem) {
            setError(problem);
            return;
          }
          setError(undefined);
          store.update(
            (doc) => {
              doc.root = v as typeof doc.root;
            },
            { coalesce: "root:json" },
          );
        }}
      />
      {error && (
        <IssueMessages
          issues={[
            { severity: "error", code: "input", message: error, path: "" },
          ]}
        />
      )}
    </Field>
  );
};
