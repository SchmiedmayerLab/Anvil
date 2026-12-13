//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * Units for quantity questions, with the FHIR extensions
 * questionnaire-unitOption (a list of allowed units) and
 * questionnaire-unitValueSet (a value set of units, for example one contained
 * in the questionnaire).
 */
import {
  addValueSet,
  type Coding,
  COMMON_UCUM_UNITS,
  type Extension,
  extensionIndex,
  FHIR_PATTERNS,
  findItem,
  getExtension,
  getExtensionValue,
  issueIsAt,
  isValueSet,
  type ItemData,
  itemName,
  localReference,
  type Quantity,
  removeExtension,
  resolveContained,
  setExtensionValue,
  sharedSystem,
  UCUM_SYSTEM,
  UNIT_OPTION_URL,
  UNIT_VALUE_SET_URL,
  unitChoices,
  unitLabel,
  unitOptionIndices,
  unitOptions,
} from "@schmiedmayerlab/anvil-core";
import { Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { DefaultControl } from "../../preview/controls";
import { useEditor, useItemIssues } from "../../store/context";
import {
  Button,
  Field,
  IconButton,
  IssueMessages,
  TextInput,
} from "../../ui/controls";
import { flashPath } from "../../ui/flash";
import { DragHandle, moveInArray, ReorderList } from "../../ui/reorder";
import { ValueSetEditor, ValueSetPicker } from "../core/valueSetFields";
import { type ItemFieldProps, type PreviewItemProps } from "../types";

const UnitOptionsField = ({ item, uid, update }: ItemFieldProps) => {
  const listId = useId();
  const systemId = useId();
  const rows = unitOptions(item).map(({ index, ext }) => ({
    n: index,
    unit: (ext.valueCoding ?? {}) as Coding,
  }));
  const indices = rows.map(({ n }) => n);
  const issues = useItemIssues(uid);
  const system = sharedSystem(rows.map(({ unit }) => unit));
  const coalesce = { coalesce: `${uid}:unitOption` };

  /** Change the Coding of the unit at extension position `n`. */
  const editUnit = (n: number, fn: (c: Coding) => void) =>
    update((d) => {
      const ext = d.extension?.[n];
      if (!ext) return;
      ext.valueCoding ??= {};
      fn(ext.valueCoding);
    }, coalesce);
  /** Set the code of a unit; picking a suggestion fills in its display text. */
  const setUnitCode = (n: number, v: string | undefined) =>
    editUnit(n, (c) => {
      if (v === undefined) delete c.code;
      else c.code = v;
      const known = COMMON_UCUM_UNITS.find((u) => u.code === v);
      if (known && !c.display && (c.system ?? UCUM_SYSTEM) === UCUM_SYSTEM)
        c.display = known.display;
    });
  const add = () =>
    update((d) => {
      d.extension ??= [];
      const list = d.extension;
      const last = unitOptionIndices(d).at(-1);
      const ext: Extension = {
        url: UNIT_OPTION_URL,
        valueCoding: { ...(system ? { system } : {}), code: "" },
      };
      list.splice(last === undefined ? list.length : last + 1, 0, ext);
    });
  /** Reorder the units among themselves; other extensions keep their places. */
  const moveUnit = (from: number, to: number) =>
    update((d) => {
      const list = d.extension;
      if (!list) return;
      const slots = unitOptions(d);
      const units = slots.map(({ ext }) => ext);
      moveInArray(units, from, to);
      for (const [k, { index }] of slots.entries()) {
        const unit = units[k];
        if (unit) list[index] = unit;
      }
    });

  return (
    <Field
      label="Units"
      hint={
        indices.length === 0 ?
          "Without units, respondents can type any unit. UCUM codes such as kg or [lb_av] work best."
        : undefined
      }
      issues={issues.filter(
        (i) => i.code === "std.unit.both" || i.code === "std.unit.type",
      )}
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
            placeholder={
              system === null ?
                "(differs between units)"
              : "code system URI for every unit"
            }
            value={system ?? undefined}
            pattern={FHIR_PATTERNS.uri}
            onChange={(v) =>
              update((d) => {
                for (const { ext } of unitOptions(d)) {
                  ext.valueCoding ??= {};
                  const c = ext.valueCoding;
                  if (v === undefined) delete c.system;
                  else c.system = v;
                }
              }, coalesce)
            }
          />
        </div>
      )}
      <ReorderList
        className="anvil-option-list"
        count={indices.length}
        onMove={moveUnit}
      >
        {(reorder) =>
          rows.map(({ n, unit }, k) => {
            return (
              <li
                key={n}
                {...reorder.rowProps(k, "anvil-option")}
                data-flash-path={flashPath(uid, `extension[${n}]`)}
              >
                <div className="anvil-option-main">
                  <DragHandle
                    label={`Move unit ${k + 1}`}
                    {...reorder.handleProps(k)}
                  />
                  <TextInput
                    aria-label={`Unit ${k + 1} code`}
                    placeholder="code, e.g. kg"
                    monospace
                    list={listId}
                    value={unit.code}
                    onChange={(v) => setUnitCode(n, v)}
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
                          if (!d.extension) return;
                          d.extension.splice(n, 1);
                          if (d.extension.length === 0) delete d.extension;
                        })
                      }
                    />
                  </div>
                </div>
                <IssueMessages
                  issues={issues.filter((i) => issueIsAt(i, `extension[${n}]`))}
                />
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
};

const UnitValueSetField = ({ item, uid, update, document }: ItemFieldProps) => {
  const id = useId();
  const { store } = useEditor();
  const value = getExtensionValue<string>(
    item,
    UNIT_VALUE_SET_URL,
    "Canonical",
  );
  const at = extensionIndex(item, UNIT_VALUE_SET_URL);
  const issues = useItemIssues(uid).filter(
    (i) => at >= 0 && issueIsAt(i, `extension[${at}]`),
  );
  const local = resolveContained(document.root, value);
  return (
    <Field
      label="Unit value set"
      htmlFor={id}
      hint={
        local ? undefined : (
          "Instead of listing units, take them from a value set"
        )
      }
      issues={issues}
    >
      <ValueSetPicker
        id={id}
        value={value}
        onChange={(v) =>
          update(
            (d) =>
              v === undefined ?
                removeExtension(d, UNIT_VALUE_SET_URL)
              : setExtensionValue(d, UNIT_VALUE_SET_URL, "Canonical", v),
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
              const vsId = addValueSet(
                doc,
                `${loc.item.data.linkId || "item"}-units`,
              );
              const vs = doc.root.contained?.at(-1);
              if (isValueSet(vs))
                vs.compose = {
                  include: [{ system: UCUM_SYSTEM, concept: [] }],
                };
              setExtensionValue(
                loc.item.data,
                UNIT_VALUE_SET_URL,
                "Canonical",
                localReference(vsId),
              );
            },
            {
              label: `Created a unit value set for ${itemName({ uid, data: item, children: [] })}`,
            },
          )
        }
      />
      {local && isValueSet(local.resource) && (
        <ValueSetEditor index={local.index} />
      )}
    </Field>
  );
};

export const unitFields = [
  {
    id: "std.unitOption",
    section: "answers",
    order: 15,
    extensionUrls: [UNIT_OPTION_URL],
    appliesTo: (item: ItemData) =>
      item.type === "quantity" || unitOptionIndices(item).length > 0,
    component: UnitOptionsField,
  },
  {
    id: "std.unitValueSet",
    section: "answers",
    order: 16,
    extensionUrls: [UNIT_VALUE_SET_URL],
    appliesTo: (item: ItemData) =>
      item.type === "quantity" ||
      getExtension(item, UNIT_VALUE_SET_URL) !== undefined,
    component: UnitValueSetField,
  },
];

/** Number input plus a unit picker built from the item's units. */
export const QuantityWithUnitsControl = (props: PreviewItemProps) => {
  const { item, answers, setAnswers, inputId, disabled, document } = props;
  // The unit picked before a number is entered (an answer needs a value).
  const [picked, setPicked] = useState(0);
  const units = unitChoices(item, document);
  if (units.length === 0) return <DefaultControl {...props} />;
  const q = (answers[0]?.value as Quantity | undefined) ?? {};
  const answered = units.findIndex(
    (u) =>
      u.code === q.code && (!q.system || !u.system || u.system === q.system),
  );
  const index = answered >= 0 ? answered : Math.min(picked, units.length - 1);
  const onlyUnit = units.length === 1 ? units[0] : undefined;
  const write = (value: number | undefined, unit: Coding) =>
    setAnswers(
      value === undefined ?
        []
      : [
          {
            type: "Quantity",
            value: {
              value,
              unit: unitLabel(unit),
              ...(unit.system ? { system: unit.system } : {}),
              code: unit.code,
            },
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
        value={q.value ?? ""}
        onChange={(event) => {
          const unit = units[index];
          if (unit)
            write(
              event.target.value === "" ?
                undefined
              : Number(event.target.value),
              unit,
            );
        }}
      />
      {onlyUnit ?
        <span className="anvil-pv-unit">{unitLabel(onlyUnit)}</span>
      : <select
          className="anvil-pv-input anvil-pv-narrow"
          aria-label="Unit"
          disabled={disabled}
          value={index}
          onChange={(event) => {
            const choice = Number(event.target.value);
            setPicked(choice);
            const unit = units[choice];
            if (unit) write(q.value, unit);
          }}
        >
          {units.map((u, i) => (
            <option key={i} value={i}>
              {unitLabel(u)}
            </option>
          ))}
        </select>
      }
    </span>
  );
};
