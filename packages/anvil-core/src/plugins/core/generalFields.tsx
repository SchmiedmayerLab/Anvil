//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { Eraser, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ItemData } from '../../document/model';
import { findDependents, findItem, renameLinkIdReferences } from '../../document/tree';
import { ANSWER_LIST_ITEM_TYPES, ITEM_TYPE_LABELS, MAX_LENGTH_ITEM_TYPES } from '../../fhir/constants';
import type { Coding, QuestionnaireItemType } from '../../fhir/types';
import { FHIR_PATTERNS } from '../../fhir/values';
import { useEditor, useItemIssues } from '../../store/context';
import { Button, Checkbox, CodingInput, Field, IconButton, NumberInput, Select, TextInput } from '../../ui/controls';
import { flashPath } from '../../ui/flash';
import type { ItemFieldProps } from '../types';
import { ITEM_TYPE_CATEGORIES, ITEM_TYPE_ORDER } from './templates';

/** Event name the outline dispatches to focus the text field of a new item. */
export const FOCUS_TEXT_EVENT = 'anvil:focus-item-text';

export function LinkIdField({ item, uid, document }: ItemFieldProps) {
  const { store } = useEditor();
  const id = useId();
  const [draft, setDraft] = useState(item.linkId);
  const [shown, setShown] = useState(item.linkId);
  const issues = useItemIssues(uid, 'linkId');
  // Adopt outside changes (undo, JSON edits) to the linkId.
  if (item.linkId !== shown) {
    setShown(item.linkId);
    setDraft(item.linkId);
  }

  const commit = () => {
    const next = (draft ?? '').trim();
    setDraft(next);
    if (next === item.linkId) return;
    const previous = item.linkId;
    store.update((doc) => {
      const loc = findItem(doc, uid);
      if (!loc) return;
      loc.item.data.linkId = next;
      // Conditions that pointed at this item follow the rename, unless another item
      // still has the old linkId (a duplicate) and the conditions may mean that one.
      if (previous && next && countLinkId(doc.items, previous) === 0) renameLinkIdReferences(doc, previous, next);
    });
  };

  const dependents = item.linkId ? findDependents(document, item.linkId).length : 0;
  return (
    <Field
      label="Link ID"
      htmlFor={id}
      issues={issues}
      hint={
        dependents > 0
          ? `${dependents === 1 ? '1 condition refers' : `${dependents} conditions refer`} to this item; renaming updates them.`
          : undefined
      }
    >
      <TextInput
        id={id}
        monospace
        value={draft}
        onChange={(v) => setDraft(v ?? '')}
        onBlur={commit}
        aria-label="Link ID"
      />
    </Field>
  );
}

function countLinkId(items: Array<{ data: ItemData; children: unknown[] }>, linkId: string): number {
  let n = 0;
  const visit = (list: Array<{ data: ItemData; children: unknown[] }>) => {
    for (const it of list) {
      if (it.data.linkId === linkId) n += 1;
      visit(it.children as Array<{ data: ItemData; children: unknown[] }>);
    }
  };
  visit(items);
  return n;
}

/** Elements that are not allowed for an item type (per the R4 invariants). */
export function inapplicableElements(item: ItemData, type: QuestionnaireItemType = item.type): Array<keyof ItemData> {
  const out: Array<keyof ItemData> = [];
  const present = (k: keyof ItemData) => item[k] !== undefined;
  if (type === 'display') {
    for (const k of ['required', 'repeats', 'readOnly', 'code'] as const) if (present(k)) out.push(k);
  }
  if (type === 'group' || type === 'display') {
    if (present('initial')) out.push('initial');
  }
  if (!ANSWER_LIST_ITEM_TYPES.includes(type)) {
    if (present('answerOption')) out.push('answerOption');
    if (present('answerValueSet')) out.push('answerValueSet');
  }
  if (present('maxLength') && !MAX_LENGTH_ITEM_TYPES.includes(type)) out.push('maxLength');
  return out;
}

export function TypeField({ item, uid, update }: ItemFieldProps) {
  const id = useId();
  const issues = useItemIssues(uid, 'type');
  const stale = inapplicableElements(item);
  return (
    <Field label="Type" htmlFor={id} issues={issues}>
      <Select
        id={id}
        value={item.type}
        options={ITEM_TYPE_ORDER.map((t) => ({ value: t, label: ITEM_TYPE_LABELS[t], group: ITEM_TYPE_CATEGORIES[t] }))}
        onChange={(t) => t && update((d) => void (d.type = t))}
      />
      {stale.length > 0 && (
        <div className="anvil-callout">
          <span>
            {ITEM_TYPE_LABELS[item.type] ?? item.type} items cannot have: {stale.join(', ')}.
          </span>
          <Button size="sm" icon={Eraser} onClick={() => update((d) => stale.forEach((k) => delete d[k]))}>
            Remove
          </Button>
        </div>
      )}
    </Field>
  );
}

export function TextField({ item, uid, update }: ItemFieldProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const issues = useItemIssues(uid, 'text');
  useEffect(() => {
    const onFocus = (e: Event) => {
      if ((e as CustomEvent<string>).detail === uid) ref.current?.querySelector('textarea')?.focus();
    };
    window.addEventListener(FOCUS_TEXT_EVENT, onFocus);
    return () => window.removeEventListener(FOCUS_TEXT_EVENT, onFocus);
  }, [uid]);
  return (
    <div ref={ref}>
      <Field
        label={item.type === 'display' ? 'Text' : item.type === 'group' ? 'Heading' : 'Question'}
        htmlFor={id}
        issues={issues}
      >
        <TextInput
          id={id}
          multiline
          rows={2}
          value={item.text}
          onChange={(v) =>
            update((d) => void (v === undefined ? delete d.text : (d.text = v)), { coalesce: `${uid}:text` })
          }
        />
      </Field>
    </div>
  );
}

export function PrefixField({ item, uid, update }: ItemFieldProps) {
  const id = useId();
  return (
    <Field label="Prefix" htmlFor={id} hint='Shown before the text, e.g. "1." or "a)"'>
      <TextInput
        id={id}
        value={item.prefix}
        onChange={(v) =>
          update((d) => void (v === undefined ? delete d.prefix : (d.prefix = v)), { coalesce: `${uid}:prefix` })
        }
      />
    </Field>
  );
}

export function FlagsField({ item, uid, update }: ItemFieldProps) {
  const issues = useItemIssues(uid).filter((i) => /\.(required|repeats|readOnly)$/.test(i.path));
  const set = (key: 'required' | 'repeats' | 'readOnly') => (v: true | undefined) =>
    update((d) => void (v === undefined ? delete d[key] : (d[key] = v)));
  return (
    <div className="anvil-field">
      <div className="anvil-flags">
        <Checkbox label="Required" checked={item.required} onChange={set('required')} />
        <Checkbox
          label="Repeats"
          hint={item.type === 'group' ? 'Can be filled in several times' : 'Allows several answers'}
          checked={item.repeats}
          onChange={set('repeats')}
        />
        {item.type !== 'group' && <Checkbox label="Read-only" checked={item.readOnly} onChange={set('readOnly')} />}
      </div>
      {issues.length > 0 && (
        <ul className="anvil-issue-messages">
          {issues.map((i, n) => (
            <li key={n} className={`anvil-sev-${i.severity}`}>
              {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MaxLengthField({ item, uid, update }: ItemFieldProps) {
  const id = useId();
  return (
    <Field label="Maximum length" htmlFor={id} issues={useItemIssues(uid, 'maxLength')}>
      <NumberInput
        id={id}
        integer
        min={1}
        value={item.maxLength}
        onChange={(v) =>
          update((d) => void (v === undefined ? delete d.maxLength : (d.maxLength = v)), {
            coalesce: `${uid}:maxLength`,
          })
        }
      />
    </Field>
  );
}

export function DefinitionField({ item, uid, update }: ItemFieldProps) {
  const id = useId();
  return (
    <Field
      label="Definition"
      htmlFor={id}
      hint="URI of the element this item maps to, e.g. for data extraction"
      issues={useItemIssues(uid, 'definition')}
    >
      <TextInput
        id={id}
        monospace
        value={item.definition}
        pattern={FHIR_PATTERNS.uri}
        patternMessage="A URI cannot contain spaces"
        onChange={(v) =>
          update((d) => void (v === undefined ? delete d.definition : (d.definition = v)), {
            coalesce: `${uid}:definition`,
          })
        }
      />
    </Field>
  );
}

/** Edit a list of Codings (item.code, Questionnaire.code). */
export function CodingListEditor({
  label,
  hint,
  value,
  onChange,
  flashBase,
}: {
  label: string;
  hint?: string;
  value: Coding[] | undefined;
  onChange: (value: Coding[] | undefined, coalesce?: boolean) => void;
  /** Where the list sits, e.g. `flashPath(uid, 'code')`, so an undo can highlight a single row. */
  flashBase?: string;
}) {
  const list = value ?? [];
  return (
    <Field label={label} hint={hint}>
      {list.map((c, i) => (
        <div key={i} className="anvil-row" data-flash-path={flashBase ? `${flashBase}[${i}]` : undefined}>
          <CodingInput
            value={c}
            onChange={(next) =>
              onChange(
                list.map((x, j) => (j === i ? (next ?? {}) : x)),
                true,
              )
            }
          />
          <IconButton
            icon={Trash2}
            label="Remove code"
            onClick={() => onChange(list.filter((_, j) => j !== i).length ? list.filter((_, j) => j !== i) : undefined)}
          />
        </div>
      ))}
      <div>
        <Button size="sm" icon={Plus} onClick={() => onChange([...list, { system: '', code: '' }])}>
          Add code
        </Button>
      </div>
    </Field>
  );
}

export function ItemCodeField({ item, uid, update }: ItemFieldProps) {
  return (
    <CodingListEditor
      label="Codes"
      hint="Terminology codes for the question, e.g. LOINC"
      flashBase={flashPath(uid, 'code')}
      value={item.code}
      onChange={(v, coalesce) =>
        update(
          (d) => void (v === undefined ? delete d.code : (d.code = v)),
          coalesce ? { coalesce: `${uid}:code` } : undefined,
        )
      }
    />
  );
}
