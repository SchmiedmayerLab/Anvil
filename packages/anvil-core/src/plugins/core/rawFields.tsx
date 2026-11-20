//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Escape hatches: a generic editor for any extension no dedicated field
 * handles, and a JSON editor for the selected element.
 */
import type { Draft } from 'immer';
import { Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { describeItemShapeProblem, describeShapeProblem } from '../../document/io';
import { findItem } from '../../document/tree';
import type { Element, Extension } from '../../fhir/types';
import { choiceKeys, defaultValueFor, FHIR_PATTERNS, isKnownSuffix } from '../../fhir/values';
import { useEditor, useItemIssues } from '../../store/context';
import { issueIsAt } from '../../validation/types';
import {
  Button,
  Field,
  IconButton,
  IssueMessages,
  JsonValueInput,
  Select,
  TextInput,
  ValueInput,
} from '../../ui/controls';
import type { PluginRegistry } from '../registry';
import type { ItemFieldProps, QuestionnaireFieldProps, UpdateOptions } from '../types';
import { isObject } from '../../json';

/** Value types the generic editor can show as a form input instead of JSON. */
const SIMPLE_TYPES = [
  'Boolean',
  'Integer',
  'Decimal',
  'String',
  'Code',
  'Uri',
  'Url',
  'Canonical',
  'Markdown',
  'Date',
  'DateTime',
  'Time',
  'Coding',
  'Quantity',
  'Reference',
];

const ADDABLE_TYPES = [...SIMPLE_TYPES, 'CodeableConcept', 'Expression', '(nested extensions)'];

interface ExtensionListProps {
  element: Element;
  target: 'item' | 'questionnaire';
  registry: PluginRegistry;
  issuesFor: string | null;
  coalescePrefix: string;
  update: (recipe: (draft: Draft<Element>) => void, options?: UpdateOptions) => void;
}

function ExtensionList({ element, target, registry, issuesFor, coalescePrefix, update }: ExtensionListProps) {
  const managed = registry.managedExtensionUrls(target);
  const all = element.extension ?? [];
  const issues = useItemIssues(issuesFor, 'extension');
  const [adding, setAdding] = useState(false);
  const visible = all.map((ext, index) => ({ ext, index })).filter(({ ext }) => !managed.has(ext.url));
  const hiddenCount = all.length - visible.length;

  return (
    <Field
      label="Other extensions"
      hint={
        hiddenCount > 0
          ? `${hiddenCount} more extension${hiddenCount === 1 ? ' is' : 's are'} edited by the fields above.`
          : undefined
      }
    >
      {visible.length === 0 && !adding && <div className="anvil-muted">None</div>}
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
                (d) => void (d.extension![index] = next),
                coalesce ? { coalesce: `${coalescePrefix}:ext:${index}` } : undefined,
              )
            }
            onRemove={() =>
              update((d) => {
                d.extension!.splice(index, 1);
                if (d.extension!.length === 0) delete d.extension;
              })
            }
          />
        ))}
      </ul>
      {adding ? (
        <AddExtensionForm
          target={target}
          registry={registry}
          existing={new Set(all.map((e) => e.url))}
          onCancel={() => setAdding(false)}
          onAdd={(ext) => {
            update((d) => void (d.extension ??= []).push(ext));
            setAdding(false);
          }}
        />
      ) : (
        <div>
          <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>
            Add extension
          </Button>
        </div>
      )}
    </Field>
  );
}

function ExtensionCard({
  ext,
  registry,
  issues,
  onChange,
  onRemove,
  flashPath,
}: {
  /** Marks the card for the undo / redo highlight. */
  flashPath?: string;
  ext: Extension;
  registry: PluginRegistry;
  issues: ReturnType<typeof useItemIssues>;
  onChange: (ext: Extension, coalesce?: boolean) => void;
  onRemove: () => void;
}) {
  const def = registry.extensions.get(ext.url);
  const valueKeys = choiceKeys(ext, 'value');
  const otherKeys = Object.keys(ext).filter((k) => k !== 'url' && !valueKeys.includes(k));
  const simple = valueKeys.length === 1 && otherKeys.length === 0 && SIMPLE_TYPES.includes(valueKeys[0]!.slice(5));
  const type = valueKeys[0]?.slice(5);
  return (
    <li className="anvil-extension" data-flash-path={flashPath}>
      <div className="anvil-extension-head">
        <div className="anvil-extension-title">
          {def && <strong>{def.label}</strong>}
          <code title={ext.url}>{ext.url || '(no url)'}</code>
        </div>
        <IconButton icon={Trash2} label="Remove extension" onClick={onRemove} />
      </div>
      {simple && type ? (
        <div className="anvil-extension-value">
          <span className="anvil-type-tag">{type}</span>
          <ValueInput
            aria-label={def?.label ?? ext.url}
            type={type}
            value={ext[valueKeys[0]!]}
            onChange={(v) => onChange({ ...ext, [valueKeys[0]!]: v }, true)}
          />
        </div>
      ) : (
        <JsonValueInput value={ext} onChange={(v) => onChange(v as Extension, true)} rows={5} />
      )}
      <IssueMessages issues={issues} />
    </li>
  );
}

function AddExtensionForm({
  target,
  registry,
  existing,
  onAdd,
  onCancel,
}: {
  target: 'item' | 'questionnaire';
  registry: PluginRegistry;
  existing: Set<string>;
  onAdd: (ext: Extension) => void;
  onCancel: () => void;
}) {
  const [url, setUrl] = useState<string>();
  const known = useMemo(
    () => [...registry.extensions.values()].filter((d) => !d.context || d.context.includes(target)),
    [registry, target],
  );
  const def = url ? registry.extensions.get(url) : undefined;
  const [type, setType] = useState<string>();
  const effectiveType = type ?? def?.valueType ?? 'String';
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
            label: `${d.label}${existing.has(d.url) ? ' (already added)' : ''}`,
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
          options={ADDABLE_TYPES.map((t) => ({ value: t, label: t === '(nested extensions)' ? t : `value${t}` }))}
          onChange={(v) => v && setType(v)}
        />
        <Button
          variant="primary"
          size="sm"
          disabled={!validUrl}
          onClick={() => {
            if (!url) return;
            if (effectiveType === '(nested extensions)') onAdd({ url, extension: [] });
            else onAdd({ url, [`value${effectiveType}`]: initialFor(effectiveType) });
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
}

function initialFor(type: string): unknown {
  if (type === 'CodeableConcept') return { coding: [{ system: '', code: '' }] };
  if (type === 'Expression') return { language: 'text/fhirpath', expression: '' };
  if (!isKnownSuffix(type)) return '';
  return defaultValueFor(type);
}

export function ItemExtensionsField({ item, uid, registry, update }: ItemFieldProps) {
  return (
    <ExtensionList
      element={item}
      target="item"
      registry={registry}
      issuesFor={uid}
      coalescePrefix={uid}
      update={update as ExtensionListProps['update']}
    />
  );
}

export function QuestionnaireExtensionsField({ data, registry, update }: QuestionnaireFieldProps) {
  return (
    <ExtensionList
      element={data}
      target="questionnaire"
      registry={registry}
      issuesFor={null}
      coalescePrefix="root"
      update={update as ExtensionListProps['update']}
    />
  );
}

export function ItemJsonField({ item, uid }: ItemFieldProps) {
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
          if (!isObject(v)) return setError('The item must be a JSON object');
          if ('item' in v) return setError('Edit nested items in the outline, not here');
          const problem = describeItemShapeProblem(v, 'item', false);
          if (problem) return setError(problem);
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
      {error && <IssueMessages issues={[{ severity: 'error', code: 'input', message: error, path: '' }]} />}
    </Field>
  );
}

export function QuestionnaireJsonField({ data }: QuestionnaireFieldProps) {
  const { store } = useEditor();
  const [error, setError] = useState<string>();
  return (
    <Field label="Questionnaire JSON" hint="Every element except the items. Edits apply as soon as the JSON is valid.">
      <JsonValueInput
        value={data}
        rows={14}
        onChange={(v) => {
          if (!isObject(v)) return setError('The questionnaire must be a JSON object');
          if ('item' in v) return setError('Edit items in the outline, not here');
          if (v.resourceType !== 'Questionnaire') return setError('resourceType must stay "Questionnaire"');
          const problem = describeShapeProblem(v, 'Questionnaire', false);
          if (problem) return setError(problem);
          setError(undefined);
          store.update((doc) => void (doc.data = v as typeof doc.data), { coalesce: 'root:json' });
        }}
      />
      {error && <IssueMessages issues={[{ severity: 'error', code: 'input', message: error, path: '' }]} />}
    </Field>
  );
}
