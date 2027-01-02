//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  addValueSet,
  containedValueSets,
  FHIR_PATTERNS,
  isLocalReference,
  isObject,
  isValueSet,
  itemsReferencing,
  localReference,
  removeContained,
  renameContainedReferences,
  type ValidationIssue,
  type ValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
  valueSetLabel,
} from "@schmiedmayerlab/anvil-core";
import { Label } from "@schmiedmayerlab/grove-design-system/components/Label";
import { Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useDocument, useEditor, useItemIssues } from "../../store/context";
import {
  Button,
  Field,
  IconButton,
  IssueMessages,
  Select,
  TextInput,
} from "../../ui/controls";
import { flashPath } from "../../ui/flash";
import { DragHandle, moveInArray, ReorderList } from "../../ui/reorder";
import { type QuestionnaireFieldProps } from "../types";

/** Issues under `path` (the path itself, or anything inside it). */
const under = (issues: ValidationIssue[], path: string) =>
  issues.filter(
    (i) =>
      i.path === path ||
      i.path.startsWith(`${path}.`) ||
      i.path.startsWith(`${path}[`),
  );

/**
 * Entry `index` of a `contained` list, read only when `index` is a number that
 * names one of the list's own entries, so a key such as `__proto__` cannot
 * reach a prototype.
 */
const containedAt = (contained: unknown, index: unknown): unknown =>
  (
    Array.isArray(contained) &&
    typeof index === "number" &&
    Object.hasOwn(contained, index)
  ) ?
    contained[index]
  : undefined;

/** compose.include[j] of `vs`, replacing missing or malformed parts with empty ones. */
const includeAt = (vs: ValueSet, j: number): ValueSetInclude => {
  const compose: NonNullable<ValueSet["compose"]> =
    isObject(vs.compose) ? vs.compose : {};
  vs.compose = compose;
  const list = Array.isArray(compose.include) ? compose.include : [];
  compose.include = list;
  const current = list[j];
  const include: ValueSetInclude = isObject(current) ? current : {};
  list[j] = include;
  return include;
};

/** concept[k] of a concept list, replacing a missing or malformed entry with an empty one. */
const conceptAt = (list: ValueSetConcept[], k: number): ValueSetConcept => {
  const current = list[k];
  const concept: ValueSetConcept = isObject(current) ? current : {};
  list[k] = concept;
  return concept;
};

/** Why `next` cannot become the id of contained resource `index`, if it cannot. */
const idProblem = (
  next: string | undefined,
  value: string | undefined,
  contained: readonly unknown[],
  index: number,
): string | undefined => {
  if (next === undefined && value)
    return "A value set needs an id; questions refer to it by its id.";
  if (
    next !== undefined &&
    contained.some((r, i) => i !== index && isObject(r) && r.id === next)
  )
    return `Another contained resource already has the id “${next}”.`;
  return undefined;
};

/** The id of a contained resource, edited on blur so references follow a rename. */
const ContainedIdInput = ({
  index,
  value,
}: {
  index: number;
  value: string | undefined;
}) => {
  const { store, notify } = useEditor();
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  // Adopt outside changes (undo, JSON edits).
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }
  const commit = () => {
    const next = (draft ?? "").trim() || undefined;
    if (next === value) {
      setDraft(next);
      return;
    }
    // Questions refer to the value set by its id, so it cannot go away or clash with another one.
    const contained = store.getState().document.root.contained ?? [];
    const problem = idProblem(next, value, contained, index);
    if (problem) {
      setDraft(value);
      notify("error", problem);
      return;
    }
    setDraft(next);
    store.update(
      (doc) => {
        const target = containedAt(doc.root.contained, index);
        if (!isObject(target)) return;
        if (next === undefined) delete target.id;
        else target.id = next;
        // References follow the rename, unless another resource still has the old id.
        const stillUsed = doc.root.contained?.some(
          (r) => isObject(r) && r.id === value,
        );
        if (value && next && !stillUsed)
          renameContainedReferences(doc, value, next);
      },
      value && next ?
        { label: `Renamed value set #${value} to #${next}` }
      : undefined,
    );
  };
  return (
    <TextInput
      aria-label="Value set id"
      monospace
      placeholder="id"
      value={draft}
      pattern={FHIR_PATTERNS.id}
      patternMessage='Use up to 64 letters, digits, "-" and "."'
      onChange={setDraft}
      onBlur={commit}
    />
  );
};

/**
 * Edits a ValueSet in the questionnaire's `contained` list: its id, title and
 * the codes it lists (compose.include concepts, grouped by system).
 */
export const ValueSetEditor = ({
  index,
  removable = false,
}: {
  index: number;
  removable?: boolean;
}) => {
  const document = useDocument();
  const { store } = useEditor();
  const editorId = useId();
  const base = `Questionnaire.contained[${index}]`;
  const issues = under(useItemIssues(null), base);
  const vs = containedAt(document.root.contained, index);
  if (!isValueSet(vs)) return null;

  const id = typeof vs.id === "string" ? vs.id : undefined;
  const users = id ? itemsReferencing(document, id) : [];
  const uses = users.length;
  // A question can name the value set by its canonical URL instead of its id.
  const byCanonical = users.some(
    ({ data }) =>
      typeof data.answerValueSet === "string" &&
      !data.answerValueSet.startsWith("#"),
  );
  const name = id ? localReference(id) : `value set ${index + 1}`;
  const edit = (
    recipe: (draft: ValueSet) => void,
    coalesce?: string,
    label?: string,
  ) =>
    store.update(
      (doc) => {
        const target = containedAt(doc.root.contained, index);
        if (isValueSet(target)) recipe(target);
      },
      {
        ...(coalesce ? { coalesce: `vs:${index}:${coalesce}` } : {}),
        ...(label ? { label } : {}),
      },
    );
  const includes = Array.isArray(vs.compose?.include) ? vs.compose.include : [];
  /** Run `fn` on include `j`'s concept list, creating compose.include[j] when needed. */
  const editConcepts = (
    j: number,
    fn: (concepts: ValueSetConcept[]) => void,
    coalesce?: string,
    label?: string,
  ) =>
    edit(
      (d) => {
        const include = includeAt(d, j);
        const concepts = Array.isArray(include.concept) ? include.concept : [];
        include.concept = concepts;
        fn(concepts);
      },
      coalesce,
      label,
    );
  /** Set or clear the code or display of concept `k` in include `j`. */
  const setConcept = (
    j: number,
    k: number,
    key: "code" | "display",
    v: string | undefined,
  ) =>
    editConcepts(
      j,
      (list) => {
        const target = conceptAt(list, k);
        if (v === undefined) Reflect.deleteProperty(target, key);
        else target[key] = v;
      },
      `${key}:${j}:${k}`,
    );
  const removeConcept = (j: number, k: number, label: string) =>
    editConcepts(
      j,
      (list) => {
        list.splice(k, 1);
      },
      undefined,
      label,
    );
  const hidden =
    includes.some(
      (inc) =>
        isObject(inc) &&
        ((Array.isArray(inc.valueSet) && inc.valueSet.length > 0) ||
          (Array.isArray(inc.filter) && inc.filter.length > 0)),
    ) ||
    (isObject(vs.expansion) && includes.length === 0);
  const own = issues.filter((i) => !/\.compose\.include\[\d+\]/.test(i.path));
  const usedBy = uses === 1 ? "1 question" : `${uses} questions`;
  const usedAs = id && !byCanonical ? ` as ${localReference(id)}` : "";

  return (
    <section
      className="anvil-valueset"
      aria-label={`Value set ${id ?? index + 1}`}
      data-flash-path={flashPath(null, `contained[${index}]`)}
    >
      <div className="anvil-valueset-head">
        <ContainedIdInput index={index} value={id} />
        <TextInput
          aria-label="Value set title"
          placeholder="title"
          value={typeof vs.title === "string" ? vs.title : undefined}
          onChange={(v) =>
            edit((d) => {
              if (v === undefined) delete d.title;
              else d.title = v;
            }, "title")
          }
        />
        {removable && (
          <IconButton
            icon={Trash2}
            label="Remove value set"
            onClick={() =>
              store.update((doc) => removeContained(doc, index), {
                label: `Removed the value set ${id ? localReference(id) : index + 1}`,
              })
            }
          />
        )}
      </div>
      <p className="anvil-field-hint">
        {uses === 0 ?
          "Not used by any question yet."
        : `Used by ${usedBy}${usedAs}.`}
      </p>
      <IssueMessages issues={own} />
      {(includes.length > 0 ? includes : [{}]).map((include, j) => {
        if (!isObject(include)) return null;
        const inc = include;
        const concepts = Array.isArray(inc.concept) ? inc.concept : [];
        const at = `${base}.compose.include[${j}]`;
        const includeIssues = under(issues, at);
        return (
          <div
            key={j}
            className="anvil-valueset-include"
            data-flash-path={flashPath(
              null,
              `contained[${index}].compose.include[${j}]`,
            )}
          >
            <div className="anvil-inline-field">
              <Label
                htmlFor={`${editorId}-system-${j}`}
                className="text-muted-foreground flex-none text-xs font-normal"
              >
                System
              </Label>
              <TextInput
                id={`${editorId}-system-${j}`}
                aria-label={`System of code list ${j + 1}`}
                monospace
                placeholder="http://example.org/fhir/CodeSystem/…"
                value={typeof inc.system === "string" ? inc.system : undefined}
                pattern={FHIR_PATTERNS.uri}
                onChange={(v) =>
                  edit((d) => {
                    const target = includeAt(d, j);
                    if (v === undefined) delete target.system;
                    else target.system = v;
                  }, `system:${j}`)
                }
              />
            </div>
            <IssueMessages
              issues={includeIssues.filter(
                (i) => !/\.concept\[\d+\]/.test(i.path),
              )}
            />
            <ReorderList
              className="anvil-option-list"
              count={concepts.length}
              onMove={(from, to) =>
                editConcepts(
                  j,
                  (list) => moveInArray(list, from, to),
                  undefined,
                  `Reordered the codes of ${name}`,
                )
              }
            >
              {(reorder) =>
                concepts.map((concept, k) => {
                  const c = isObject(concept) ? concept : {};
                  return (
                    <li
                      key={k}
                      {...reorder.rowProps(k, "anvil-option")}
                      data-flash-path={flashPath(
                        null,
                        `contained[${index}].compose.include[${j}].concept[${k}]`,
                      )}
                    >
                      <div className="anvil-option-main">
                        <DragHandle
                          label={`Move code ${k + 1}`}
                          {...reorder.handleProps(k)}
                        />
                        <TextInput
                          aria-label={`Code ${k + 1}`}
                          placeholder="code"
                          monospace
                          value={
                            typeof c.code === "string" ? c.code : undefined
                          }
                          onChange={(v) => setConcept(j, k, "code", v)}
                        />
                        <TextInput
                          aria-label={`Code ${k + 1} display`}
                          placeholder="display text"
                          value={
                            typeof c.display === "string" ?
                              c.display
                            : undefined
                          }
                          onChange={(v) => setConcept(j, k, "display", v)}
                        />
                        <div className="anvil-row-actions">
                          <IconButton
                            icon={Trash2}
                            label="Remove code"
                            onClick={() =>
                              removeConcept(
                                j,
                                k,
                                c.code ?
                                  `Removed code “${c.code}” from ${name}`
                                : `Removed a code from ${name}`,
                              )
                            }
                          />
                        </div>
                      </div>
                      <IssueMessages
                        issues={under(includeIssues, `${at}.concept[${k}]`)}
                      />
                    </li>
                  );
                })
              }
            </ReorderList>
            <div>
              <Button
                size="sm"
                icon={Plus}
                onClick={() =>
                  editConcepts(
                    j,
                    (list) => {
                      list.push({ code: "" });
                    },
                    undefined,
                    `Added a code to ${name}`,
                  )
                }
              >
                Add code
              </Button>
            </div>
          </div>
        );
      })}
      {isObject(vs.expansion) &&
        Array.isArray(vs.expansion.contains) &&
        vs.expansion.contains.length > 0 &&
        includes.length > 0 && (
          <p className="anvil-field-hint">
            As answer options, this value set offers its precomputed expansion,
            not the codes above. Update or remove it in the questionnaire JSON.
            As units, it offers the codes above.
          </p>
        )}
      {hidden && (
        <p className="anvil-field-hint">
          This value set also uses filters, other value sets or a precomputed
          expansion. Edit those in the questionnaire JSON.
        </p>
      )}
    </section>
  );
};

/** Questionnaire-level list of every contained value set. */
export const ValueSetsField = ({ data }: QuestionnaireFieldProps) => {
  const { store } = useEditor();
  const sets = containedValueSets(data);
  const others =
    (Array.isArray(data.contained) ? data.contained.length : 0) - sets.length;
  return (
    <Field
      label="Value sets"
      hint="Answer lists defined once in this questionnaire and shared by any question that picks them."
    >
      {sets.map(({ index }) => (
        <ValueSetEditor key={index} index={index} removable />
      ))}
      {others > 0 && (
        <p className="anvil-field-hint">
          {others === 1 ?
            "1 other contained resource"
          : `${others} other contained resources`}{" "}
          (edit in the questionnaire JSON).
        </p>
      )}
      <div>
        <Button
          size="sm"
          icon={Plus}
          onClick={() =>
            store.update(
              (doc) => {
                addValueSet(doc);
              },
              { label: "Added a value set" },
            )
          }
        >
          Add value set
        </Button>
      </div>
    </Field>
  );
};

const URL_CHOICE = "__url";
const NEW_CHOICE = "__new";

export interface ValueSetPickerProps {
  id?: string;
  /** The reference: `#id` for a value set in this questionnaire, or a canonical URL. */
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  /** Create a value set in this questionnaire and point at it. Omit to hide "New value set". */
  onCreate?: () => void;
  "aria-label"?: string;
}

/** Pick a value set from this questionnaire, or enter the URL of an external one. */
export const ValueSetPicker = ({
  id,
  value,
  onChange,
  onCreate,
  ...rest
}: ValueSetPickerProps) => {
  const document = useDocument();
  const [wantsUrl, setWantsUrl] = useState(false);
  const local = isLocalReference(value);
  const showUrl =
    (value !== undefined && !local) || (value === undefined && wantsUrl);
  const options = [
    ...containedValueSets(document.root).flatMap(({ valueSet }) => {
      const vsId = valueSet.id;
      return typeof vsId === "string" && vsId ?
          [
            {
              value: localReference(vsId),
              label: `${valueSetLabel(valueSet)} (#${vsId})`,
              group: "In this questionnaire",
            },
          ]
        : [];
    }),
    ...(onCreate ?
      [
        {
          value: NEW_CHOICE,
          label: "New value set…",
          group: "In this questionnaire",
        },
      ]
    : []),
    {
      value: URL_CHOICE,
      label: "External value set (URL)…",
      group: "Elsewhere",
    },
  ];
  const urlId = useId();
  let selected: string | undefined;
  if (local) selected = value;
  else if (showUrl) selected = URL_CHOICE;
  return (
    <>
      <Select
        id={id}
        aria-label={rest["aria-label"]}
        value={selected}
        emptyLabel="None"
        options={options}
        onChange={(next) => {
          if (next === NEW_CHOICE) {
            setWantsUrl(false);
            onCreate?.();
          } else if (next === URL_CHOICE) {
            setWantsUrl(true);
            if (local) onChange(undefined);
          } else {
            setWantsUrl(false);
            onChange(next);
          }
        }}
      />
      {showUrl && (
        <TextInput
          id={urlId}
          aria-label="Value set URL"
          monospace
          placeholder="http://example.org/fhir/ValueSet/…"
          value={value}
          pattern={FHIR_PATTERNS.uri}
          patternMessage="A URL cannot contain spaces"
          onChange={onChange}
        />
      )}
    </>
  );
};
