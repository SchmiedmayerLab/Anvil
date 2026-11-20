//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Schmiedmayer Lab and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Units for quantity questions, with the FHIR extensions
 * questionnaire-unitOption (a list of allowed units) and
 * questionnaire-unitValueSet (a value set of units, for example one contained
 * in the questionnaire).
 */
import { Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import type { EditorDocument, ItemData } from '../../document/model';
import { itemName } from '../../document/diff';
import { findItem } from '../../document/tree';
import { addValueSet } from '../../document/valueSets';
import { getExtension, getExtensionValue, removeExtension, setExtensionValue } from '../../fhir/extensions';
import type { Coding, Extension, Quantity } from '../../fhir/types';
import { isValueSet, localReference, resolveContained, resolveValueSet, valueSetCodings } from '../../fhir/valueSets';
import { FHIR_PATTERNS } from '../../fhir/values';
import { DefaultControl } from '../../preview/controls';
import { useEditor, useItemIssues } from '../../store/context';
import { Button, Field, IconButton, IssueMessages, TextInput } from '../../ui/controls';
import { flashPath } from '../../ui/flash';
import { DragHandle, moveInArray, ReorderList } from '../../ui/reorder';
import { issueIsAt, itemIssue, type ValidationContext, type ValidationIssue } from '../../validation/types';
import { ValueSetEditor, ValueSetPicker } from '../core/valueSetFields';
import type { ItemFieldProps, PreviewItemProps } from '../types';

const SD = 'http://hl7.org/fhir/StructureDefinition';
export const UNIT_OPTION_URL = `${SD}/questionnaire-unitOption`;
export const UNIT_VALUE_SET_URL = `${SD}/questionnaire-unitValueSet`;
export const UCUM_SYSTEM = 'http://unitsofmeasure.org';

/** Common UCUM units, suggested while typing a unit code. */
export const COMMON_UCUM_UNITS: ReadonlyArray<{ code: string; display: string }> = [
  { code: 'kg', display: 'kg' },
  { code: 'g', display: 'g' },
  { code: '[lb_av]', display: 'lb' },
  { code: 'cm', display: 'cm' },
  { code: 'm', display: 'm' },
  { code: '[in_i]', display: 'in' },
  { code: '[ft_i]', display: 'ft' },
  { code: 'Cel', display: '°C' },
  { code: '[degF]', display: '°F' },
  { code: 'mm[Hg]', display: 'mmHg' },
  { code: '/min', display: 'per minute' },
  { code: '%', display: '%' },
  { code: 'L', display: 'L' },
  { code: 'mL', display: 'mL' },
  { code: 'mg', display: 'mg' },
  { code: 'mg/dL', display: 'mg/dL' },
  { code: 'mmol/L', display: 'mmol/L' },
  { code: 'kcal', display: 'kcal' },
  { code: 'min', display: 'minutes' },
  { code: 'h', display: 'hours' },
  { code: 'd', display: 'days' },
  { code: 'wk', display: 'weeks' },
];

/** Positions of the unitOption extensions in the item's extension list. */
function unitOptionIndices(item: ItemData): number[] {
  return (Array.isArray(item.extension) ? item.extension : []).flatMap((e, i) =>
    e?.url === UNIT_OPTION_URL ? [i] : [],
  );
}

export function hasUnits(item: ItemData): boolean {
  return unitOptionIndices(item).length > 0 || getExtension(item, UNIT_VALUE_SET_URL) !== undefined;
}

/** The units a respondent can pick: the unit options, else the codes of a contained unit value set. */
export function unitChoices(item: ItemData, document?: EditorDocument): Coding[] {
  const options = unitOptionIndices(item).flatMap((i) => {
    const c = item.extension![i]!.valueCoding as Coding | undefined;
    return c && typeof c === 'object' && c.code ? [c] : [];
  });
  if (options.length > 0 || !document) return options;
  const vs = resolveValueSet(document.data, getExtensionValue<string>(item, UNIT_VALUE_SET_URL, 'Canonical'));
  return vs ? valueSetCodings(vs) : [];
}

const unitLabel = (c: Coding) => c.display || c.code || '';

function UnitOptionsField({ item, uid, update }: ItemFieldProps) {
  const listId = useId();
  const systemId = useId();
  const indices = unitOptionIndices(item);
  const issues = useItemIssues(uid);
  const units = indices.map((i) => (item.extension![i]!.valueCoding ?? {}) as Coding);
  const systems = new Set(units.map((u) => u.system));
  const system = systems.size === 1 ? [...systems][0] : systems.size > 1 ? null : UCUM_SYSTEM;
  const coalesce = { coalesce: `${uid}:unitOption` };

  /** Change the Coding of the unit at extension position `n`. */
  const editUnit = (n: number, fn: (c: Coding) => void) =>
    update((d) => {
      const ext = d.extension?.[n];
      if (ext) fn((ext.valueCoding ??= {}) as Coding);
    }, coalesce);
  const add = () =>
    update((d) => {
      const list = (d.extension ??= []);
      const last = unitOptionIndices(d).at(-1);
      const ext: Extension = { url: UNIT_OPTION_URL, valueCoding: { ...(system ? { system } : {}), code: '' } };
      list.splice(last === undefined ? list.length : last + 1, 0, ext);
    });
  /** Reorder the units among themselves; other extensions keep their places. */
  const moveUnit = (from: number, to: number) =>
    update((d) => {
      const slots = unitOptionIndices(d);
      const units = slots.map((n) => d.extension![n]!);
      moveInArray(units, from, to);
      slots.forEach((n, k) => void (d.extension![n] = units[k]!));
    });

  return (
    <Field
      label="Units"
      hint={
        indices.length === 0
          ? 'Without units, respondents can type any unit. UCUM codes such as kg or [lb_av] work best.'
          : undefined
      }
      issues={issues.filter((i) => i.code === 'std.unit.both' || i.code === 'std.unit.type')}
    >
      <datalist id={listId}>
        {COMMON_UCUM_UNITS.map((u) => (
          <option key={u.code} value={u.code}>
            {u.display}
          </option>
        ))}
      </datalist>
      {indices.length > 0 && (
        <div className="anvil-inline-field">
          <label htmlFor={systemId}>System</label>
          <TextInput
            id={systemId}
            monospace
            placeholder={system === null ? '(differs between units)' : 'code system URI for every unit'}
            value={system ?? undefined}
            pattern={FHIR_PATTERNS.uri}
            onChange={(v) =>
              update((d) => {
                for (const n of unitOptionIndices(d)) {
                  const c = (d.extension![n]!.valueCoding ??= {}) as Coding;
                  if (v === undefined) delete c.system;
                  else c.system = v;
                }
              }, coalesce)
            }
          />
        </div>
      )}
      <ReorderList className="anvil-option-list" count={indices.length} onMove={moveUnit}>
        {(reorder) =>
          indices.map((n, k) => {
            const unit = units[k]!;
            return (
              <li key={n} {...reorder.rowProps(k, 'anvil-option')} data-flash-path={flashPath(uid, `extension[${n}]`)}>
                <div className="anvil-option-main">
                  <DragHandle label={`Move unit ${k + 1}`} {...reorder.handleProps(k)} />
                  <TextInput
                    aria-label={`Unit ${k + 1} code`}
                    placeholder="code, e.g. kg"
                    monospace
                    list={listId}
                    value={unit.code}
                    onChange={(v) =>
                      editUnit(n, (c) => {
                        if (v === undefined) delete c.code;
                        else c.code = v;
                        // Picking a suggestion fills in its display text.
                        const known = COMMON_UCUM_UNITS.find((u) => u.code === v);
                        if (known && !c.display && (c.system ?? UCUM_SYSTEM) === UCUM_SYSTEM) c.display = known.display;
                      })
                    }
                  />
                  <TextInput
                    aria-label={`Unit ${k + 1} display`}
                    placeholder="shown as"
                    value={unit.display}
                    onChange={(v) =>
                      editUnit(n, (c) => {
                        if (v === undefined) delete c.display;
                        else c.display = v;
                      })
                    }
                  />
                  <div className="anvil-row-actions">
                    <IconButton
                      icon={Trash2}
                      label="Remove unit"
                      onClick={() =>
                        update((d) => {
                          d.extension!.splice(n, 1);
                          if (d.extension!.length === 0) delete d.extension;
                        })
                      }
                    />
                  </div>
                </div>
                <IssueMessages issues={issues.filter((i) => issueIsAt(i, `extension[${n}]`))} />
              </li>
            );
          })
        }
      </ReorderList>
      <div>
        <Button size="sm" icon={Plus} onClick={add}>
          Add unit
        </Button>
      </div>
    </Field>
  );
}

function UnitValueSetField({ item, uid, update, document }: ItemFieldProps) {
  const id = useId();
  const { store } = useEditor();
  const value = getExtensionValue<string>(item, UNIT_VALUE_SET_URL, 'Canonical');
  const at = (item.extension ?? []).findIndex((e) => e?.url === UNIT_VALUE_SET_URL);
  const issues = useItemIssues(uid).filter((i) => at >= 0 && issueIsAt(i, `extension[${at}]`));
  const local = resolveContained(document.data, value);
  return (
    <Field
      label="Unit value set"
      htmlFor={id}
      hint={local ? undefined : 'Instead of listing units, take them from a value set'}
      issues={issues}
    >
      <ValueSetPicker
        id={id}
        value={value}
        onChange={(v) =>
          update(
            (d) =>
              v === undefined
                ? removeExtension(d, UNIT_VALUE_SET_URL)
                : setExtensionValue(d, UNIT_VALUE_SET_URL, 'Canonical', v),
            {
              coalesce: `${uid}:unitValueSet`,
            },
          )
        }
        onCreate={() =>
          store.update(
            (doc) => {
              const loc = findItem(doc, uid);
              if (!loc) return;
              const vsId = addValueSet(doc, `${loc.item.data.linkId || 'item'}-units`);
              const vs = doc.data.contained!.at(-1);
              if (isValueSet(vs)) vs.compose = { include: [{ system: UCUM_SYSTEM, concept: [] }] };
              setExtensionValue(loc.item.data, UNIT_VALUE_SET_URL, 'Canonical', localReference(vsId));
            },
            { label: `Created a unit value set for ${itemName({ uid, data: item, children: [] })}` },
          )
        }
      />
      {local && isValueSet(local.resource) && <ValueSetEditor index={local.index} />}
    </Field>
  );
}

export const unitFields = [
  {
    id: 'std.unitOption',
    section: 'answers',
    order: 15,
    extensionUrls: [UNIT_OPTION_URL],
    appliesTo: (item: ItemData) => item.type === 'quantity' || unitOptionIndices(item).length > 0,
    component: UnitOptionsField,
  },
  {
    id: 'std.unitValueSet',
    section: 'answers',
    order: 16,
    extensionUrls: [UNIT_VALUE_SET_URL],
    appliesTo: (item: ItemData) => item.type === 'quantity' || getExtension(item, UNIT_VALUE_SET_URL) !== undefined,
    component: UnitValueSetField,
  },
];

export function validateUnits(ctx: ValidationContext): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const v of ctx.items) {
    const item = v.item;
    const indices = unitOptionIndices(item);
    const vsAt = (Array.isArray(item.extension) ? item.extension : []).findIndex((e) => e?.url === UNIT_VALUE_SET_URL);
    if (indices.length === 0 && vsAt < 0) continue;
    const first = `extension[${indices[0] ?? vsAt}]`;
    if (item.type !== 'quantity') {
      issues.push(
        itemIssue(v, 'warning', 'std.unit.type', `Units only apply to quantity questions, not ${item.type}`, first),
      );
      continue;
    }
    if (indices.length > 0 && vsAt >= 0) {
      issues.push(
        itemIssue(
          v,
          'warning',
          'std.unit.both',
          'Use either a list of units or a unit value set, not both',
          `extension[${vsAt}]`,
        ),
      );
    }
    const seen = new Set<string>();
    for (const n of indices) {
      const c = item.extension![n]!.valueCoding as Coding | undefined;
      if (!c || typeof c !== 'object' || !c.code) {
        issues.push(itemIssue(v, 'warning', 'std.unitOption.code', 'Unit has no code', `extension[${n}]`));
        continue;
      }
      const key = `${c.system ?? ''}|${c.code}`;
      if (seen.has(key))
        issues.push(
          itemIssue(v, 'warning', 'std.unitOption.duplicate', `Unit "${c.code}" is listed twice`, `extension[${n}]`),
        );
      seen.add(key);
    }
    const units = unitChoices(item, { data: ctx.questionnaire, items: [] });
    if (units.length === 0) continue;
    (Array.isArray(item.initial) ? item.initial : []).forEach((init, i) => {
      const q = init?.valueQuantity as Quantity | undefined;
      if (!q || typeof q !== 'object' || (!q.code && !q.unit)) return;
      const known = units.some((u) =>
        q.code ? u.code === q.code && (!q.system || !u.system || q.system === u.system) : unitLabel(u) === q.unit,
      );
      if (!known)
        issues.push(
          itemIssue(
            v,
            'warning',
            'std.unit.initial',
            'The initial value uses a unit that is not one of the units',
            `initial[${i}]`,
          ),
        );
    });
  }
  return issues;
}

/** Number input plus a unit picker built from the item's units. */
export function QuantityWithUnitsControl(props: PreviewItemProps) {
  const { item, answers, setAnswers, inputId, disabled, document } = props;
  // The unit picked before a number is entered (an answer needs a value).
  const [picked, setPicked] = useState(0);
  const units = unitChoices(item, document);
  if (units.length === 0) return <DefaultControl {...props} />;
  const q = (answers[0]?.value as Quantity | undefined) ?? {};
  const answered = units.findIndex((u) => u.code === q.code && (!q.system || !u.system || u.system === q.system));
  const index = answered >= 0 ? answered : Math.min(picked, units.length - 1);
  const write = (value: number | undefined, unit: Coding) =>
    setAnswers(
      value === undefined
        ? []
        : [
            {
              type: 'Quantity',
              value: { value, unit: unitLabel(unit), ...(unit.system ? { system: unit.system } : {}), code: unit.code },
            },
          ],
    );
  return (
    <span className="anvil-pv-quantity-input">
      <input
        id={inputId}
        className="anvil-pv-input anvil-pv-narrow"
        type="number"
        step="any"
        disabled={disabled}
        value={q.value ?? ''}
        onChange={(e) => write(e.target.value === '' ? undefined : Number(e.target.value), units[index]!)}
      />
      {units.length === 1 ? (
        <span className="anvil-pv-unit">{unitLabel(units[0]!)}</span>
      ) : (
        <select
          className="anvil-pv-input anvil-pv-narrow"
          aria-label="Unit"
          disabled={disabled}
          value={index}
          onChange={(e) => {
            setPicked(Number(e.target.value));
            write(q.value, units[Number(e.target.value)]!);
          }}
        >
          {units.map((u, i) => (
            <option key={i} value={i}>
              {unitLabel(u)}
            </option>
          ))}
        </select>
      )}
    </span>
  );
}
