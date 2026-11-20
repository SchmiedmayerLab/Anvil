//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { addValueSet, itemsReferencing, removeContained, renameContainedReferences } from '../../document/valueSets';
import {
  containedValueSets,
  isLocalReference,
  isValueSet,
  localReference,
  valueSetLabel,
  type ValueSet,
  type ValueSetConcept,
  type ValueSetInclude,
} from '../../fhir/valueSets';
import { FHIR_PATTERNS } from '../../fhir/values';
import { useDocument, useEditor, useItemIssues } from '../../store/context';
import { Button, Field, IconButton, IssueMessages, Select, TextInput } from '../../ui/controls';
import { flashPath } from '../../ui/flash';
import { DragHandle, moveInArray, ReorderList } from '../../ui/reorder';
import type { ValidationIssue } from '../../validation/types';
import type { QuestionnaireFieldProps } from '../types';
import { isObject } from '../../json';

/** Issues under `path` (the path itself, or anything inside it). */
const under = (issues: ValidationIssue[], path: string) =>
  issues.filter((i) => i.path === path || i.path.startsWith(`${path}.`) || i.path.startsWith(`${path}[`));

/** The id of a contained resource, edited on blur so references follow a rename. */
function ContainedIdInput({ index, value }: { index: number; value: string | undefined }) {
  const { store, notify } = useEditor();
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  // Adopt outside changes (undo, JSON edits).
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }
  const commit = () => {
    const next = (draft ?? '').trim() || undefined;
    if (next === value) return setDraft(next);
    // Questions refer to the value set by its id, so it cannot go away or clash with another one.
    const contained = store.getState().document.data.contained ?? [];
    const problem =
      next === undefined && value
        ? 'A value set needs an id; questions refer to it by its id.'
        : next !== undefined && contained.some((r, i) => i !== index && isObject(r) && r.id === next)
          ? `Another contained resource already has the id “${next}”.`
          : undefined;
    if (problem) {
      setDraft(value);
      notify('error', problem);
      return;
    }
    setDraft(next);
    store.update(
      (doc) => {
        const target = doc.data.contained?.[index];
        if (!isObject(target)) return;
        if (next === undefined) delete target.id;
        else target.id = next;
        // References follow the rename, unless another resource still has the old id.
        const stillUsed = doc.data.contained?.some((r) => isObject(r) && r.id === value);
        if (value && next && !stillUsed) renameContainedReferences(doc, value, next);
      },
      value && next ? { label: `Renamed value set #${value} to #${next}` } : undefined,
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
}

/**
 * Edits a ValueSet in the questionnaire's `contained` list: its id, title and
 * the codes it lists (compose.include concepts, grouped by system).
 */
export function ValueSetEditor({ index, removable = false }: { index: number; removable?: boolean }) {
  const document = useDocument();
  const { store } = useEditor();
  const base = `Questionnaire.contained[${index}]`;
  const issues = under(useItemIssues(null), base);
  const vs = document.data.contained?.[index];
  if (!isValueSet(vs)) return null;

  const id = typeof vs.id === 'string' ? vs.id : undefined;
  const uses = id ? itemsReferencing(document, id).length : 0;
  const name = id ? localReference(id) : `value set ${index + 1}`;
  const edit = (recipe: (draft: ValueSet) => void, coalesce?: string, label?: string) =>
    store.update(
      (doc) => {
        const target = doc.data.contained?.[index];
        if (isValueSet(target)) recipe(target as ValueSet);
      },
      { ...(coalesce ? { coalesce: `vs:${index}:${coalesce}` } : {}), ...(label ? { label } : {}) },
    );
  const includes = Array.isArray(vs.compose?.include) ? vs.compose.include : [];
  /** Run `fn` on include `j`'s concept list, creating compose.include[j] when needed. */
  const editConcepts = (j: number, fn: (concepts: ValueSetConcept[]) => void, coalesce?: string, label?: string) =>
    edit(
      (d) => {
        const compose = (d.compose = isObject(d.compose) ? d.compose : {});
        const list = (compose.include = Array.isArray(compose.include) ? compose.include : []);
        const include = (list[j] = isObject(list[j]) ? list[j] : {});
        fn((include.concept = Array.isArray(include.concept) ? include.concept : []));
      },
      coalesce,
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
          value={typeof vs.title === 'string' ? vs.title : undefined}
          onChange={(v) => edit((d) => void (v === undefined ? delete d.title : (d.title = v)), 'title')}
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
        {uses === 0
          ? 'Not used by any question yet.'
          : `Used by ${uses === 1 ? '1 question' : `${uses} questions`}${id ? ` as ${localReference(id)}` : ''}.`}
      </p>
      <IssueMessages issues={own} />
      {(includes.length > 0 ? includes : [{}]).map((include, j) => {
        if (!isObject(include)) return null;
        const inc = include as ValueSetInclude;
        const concepts = Array.isArray(inc.concept) ? inc.concept : [];
        const at = `${base}.compose.include[${j}]`;
        const includeIssues = under(issues, at);
        return (
          <div
            key={j}
            className="anvil-valueset-include"
            data-flash-path={flashPath(null, `contained[${index}].compose.include[${j}]`)}
          >
            <div className="anvil-inline-field">
              <label>System</label>
              <TextInput
                aria-label={`System of code list ${j + 1}`}
                monospace
                placeholder="http://example.org/fhir/CodeSystem/…"
                value={typeof inc.system === 'string' ? inc.system : undefined}
                pattern={FHIR_PATTERNS.uri}
                onChange={(v) =>
                  edit((d) => {
                    const compose = (d.compose = isObject(d.compose) ? d.compose : {});
                    const list = (compose.include = Array.isArray(compose.include) ? compose.include : []);
                    const target = (list[j] = isObject(list[j]) ? list[j] : {});
                    if (v === undefined) delete target.system;
                    else target.system = v;
                  }, `system:${j}`)
                }
              />
            </div>
            <IssueMessages issues={includeIssues.filter((i) => !/\.concept\[\d+\]/.test(i.path))} />
            <ReorderList
              className="anvil-option-list"
              count={concepts.length}
              onMove={(from, to) =>
                editConcepts(j, (list) => moveInArray(list, from, to), undefined, `Reordered the codes of ${name}`)
              }
            >
              {(reorder) =>
                concepts.map((concept, k) => {
                  const c = isObject(concept) ? (concept as ValueSetConcept) : {};
                  return (
                    <li
                      key={k}
                      {...reorder.rowProps(k, 'anvil-option')}
                      data-flash-path={flashPath(null, `contained[${index}].compose.include[${j}].concept[${k}]`)}
                    >
                      <div className="anvil-option-main">
                        <DragHandle label={`Move code ${k + 1}`} {...reorder.handleProps(k)} />
                        <TextInput
                          aria-label={`Code ${k + 1}`}
                          placeholder="code"
                          monospace
                          value={typeof c.code === 'string' ? c.code : undefined}
                          onChange={(v) =>
                            editConcepts(
                              j,
                              (list) => {
                                const target = (list[k] = isObject(list[k]) ? list[k] : {});
                                if (v === undefined) delete target.code;
                                else target.code = v;
                              },
                              `code:${j}:${k}`,
                            )
                          }
                        />
                        <TextInput
                          aria-label={`Code ${k + 1} display`}
                          placeholder="display text"
                          value={typeof c.display === 'string' ? c.display : undefined}
                          onChange={(v) =>
                            editConcepts(
                              j,
                              (list) => {
                                const target = (list[k] = isObject(list[k]) ? list[k] : {});
                                if (v === undefined) delete target.display;
                                else target.display = v;
                              },
                              `display:${j}:${k}`,
                            )
                          }
                        />
                        <div className="anvil-row-actions">
                          <IconButton
                            icon={Trash2}
                            label="Remove code"
                            onClick={() =>
                              editConcepts(
                                j,
                                (list) => void list.splice(k, 1),
                                undefined,
                                c.code ? `Removed code “${c.code}” from ${name}` : `Removed a code from ${name}`,
                              )
                            }
                          />
                        </div>
                      </div>
                      <IssueMessages issues={under(includeIssues, `${at}.concept[${k}]`)} />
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
                  editConcepts(j, (list) => void list.push({ code: '' }), undefined, `Added a code to ${name}`)
                }
              >
                Add code
              </Button>
            </div>
          </div>
        );
      })}
      {hidden && (
        <p className="anvil-field-hint">
          This value set also uses filters, other value sets or a precomputed expansion. Edit those in the questionnaire
          JSON.
        </p>
      )}
    </section>
  );
}

/** Questionnaire-level list of every contained value set. */
export function ValueSetsField({ data }: QuestionnaireFieldProps) {
  const { store } = useEditor();
  const sets = containedValueSets(data);
  const others = (Array.isArray(data.contained) ? data.contained.length : 0) - sets.length;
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
          {others === 1 ? '1 other contained resource' : `${others} other contained resources`} (edit in the
          questionnaire JSON).
        </p>
      )}
      <div>
        <Button
          size="sm"
          icon={Plus}
          onClick={() => store.update((doc) => void addValueSet(doc), { label: 'Added a value set' })}
        >
          Add value set
        </Button>
      </div>
    </Field>
  );
}

const URL_CHOICE = '__url';
const NEW_CHOICE = '__new';

export interface ValueSetPickerProps {
  id?: string;
  /** The reference: `#id` for a value set in this questionnaire, or a canonical URL. */
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  /** Create a value set in this questionnaire and point at it. Omit to hide "New value set". */
  onCreate?: () => void;
  'aria-label'?: string;
}

/** Pick a value set from this questionnaire, or enter the URL of an external one. */
export function ValueSetPicker({ id, value, onChange, onCreate, ...rest }: ValueSetPickerProps) {
  const document = useDocument();
  const [wantsUrl, setWantsUrl] = useState(false);
  const local = isLocalReference(value);
  const showUrl = (value !== undefined && !local) || (value === undefined && wantsUrl);
  const options = [
    ...containedValueSets(document.data)
      .filter(({ valueSet }) => typeof valueSet.id === 'string' && valueSet.id)
      .map(({ valueSet }) => ({
        value: localReference(valueSet.id!),
        label: `${valueSetLabel(valueSet)} (#${valueSet.id})`,
        group: 'In this questionnaire',
      })),
    ...(onCreate ? [{ value: NEW_CHOICE, label: 'New value set…', group: 'In this questionnaire' }] : []),
    { value: URL_CHOICE, label: 'External value set (URL)…', group: 'Elsewhere' },
  ];
  const urlId = useId();
  return (
    <>
      <Select
        id={id}
        aria-label={rest['aria-label']}
        value={local ? value : showUrl ? URL_CHOICE : undefined}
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
}
