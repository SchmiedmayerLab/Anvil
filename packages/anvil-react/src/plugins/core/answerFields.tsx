//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  addValueSet,
  allowedInitialTypes,
  ANSWER_LIST_ITEM_TYPES,
  ANSWER_OPTION_VALUE_TYPES,
  canMoveOptionsToValueSet,
  choiceKeys,
  type CodeConversion,
  type Coding,
  convertStringOptionsToCodes,
  defaultValueFor,
  FHIR_PATTERNS,
  findItem,
  getChoice,
  hasStringOptions,
  isValueSet,
  type ItemData,
  itemName,
  localReference,
  moveOptionsToValueSet,
  objectsOf,
  type QuestionnaireAnswerOption,
  resolveContained,
  setChoice,
  type ValueSetMove,
  type ValueType,
} from "@schmiedmayerlab/anvil-core";
import { Checkbox } from "@schmiedmayerlab/grove-design-system/components/Checkbox";
import { Label } from "@schmiedmayerlab/grove-design-system/components/Label";
import { SideLabel } from "@schmiedmayerlab/grove-design-system/components/SideLabel";
import { Library, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useDocument, useEditor, useItemIssues } from "../../store/context";
import {
  Button,
  Field,
  IconButton,
  IssueMessages,
  Select,
  TextInput,
  ValueInput,
  applyValueEdit,
} from "../../ui/controls";
import { flashPath } from "../../ui/flash";
import { DragHandle, moveInArray, ReorderList } from "../../ui/reorder";
import { type ItemFieldProps } from "../types";
import { entriesOf, entryAt } from "./entries";
import { ValueSetEditor, ValueSetPicker } from "./valueSetFields";

/** The value type new answer options get: Coding for choice items, the item's own type otherwise. */
const optionTypesFor = (item: ItemData): ValueType[] => {
  if (item.type === "choice" || item.type === "open-choice")
    return [...ANSWER_OPTION_VALUE_TYPES];
  return allowedInitialTypes(item.type).filter((t) =>
    ANSWER_OPTION_VALUE_TYPES.includes(t),
  );
};

export const answerOptionsApply = (item: ItemData): boolean =>
  item.type === "choice" ||
  item.type === "open-choice" ||
  item.answerOption !== undefined ||
  (ANSWER_LIST_ITEM_TYPES.includes(item.type) &&
    optionTypesFor(item).length > 0);

const describeConversion = ({
  options,
  initial,
  conditions,
}: CodeConversion): string => {
  const converted = `Converted ${options} ${options === 1 ? "option" : "options"} to codes`;
  const updated: string[] = [];
  if (initial > 0)
    updated.push(`${initial} initial ${initial === 1 ? "value" : "values"}`);
  if (conditions > 0)
    updated.push(
      `${conditions} ${conditions === 1 ? "condition" : "conditions"}`,
    );
  return updated.length === 0 ?
      converted
    : `${converted}, and updated ${updated.join(" and ")} that used them`;
};

const commonSystem = (
  options: QuestionnaireAnswerOption[],
): string | undefined | null => {
  const systems = new Set(
    options.filter((o) => o.valueCoding).map((o) => o.valueCoding?.system),
  );
  if (systems.size === 0) return undefined;
  if (systems.size > 1) return null; // mixed
  return [...systems][0];
};

export const AnswerOptionsField = ({ item, uid, update }: ItemFieldProps) => {
  const options = entriesOf<QuestionnaireAnswerOption>(item.answerOption);
  const { registry, store, notify } = useEditor();
  const doc = useDocument();
  const types = optionTypesFor(item).filter((t) =>
    registry.offersValueType(t, doc.root),
  );
  const presentType = getChoice(options[0], "value")?.type as
    ValueType | undefined;
  // Undefined until the author picks a type: new options then follow the existing ones.
  const [pickedType, setPickedType] = useState<ValueType>();
  const issues = useItemIssues(uid, "answerOption");
  const coalesce = { coalesce: `${uid}:answerOption` };
  const system = commonSystem(options);
  const systemId = useId();
  const name = itemName({ uid, data: item, children: [] });

  if (types.length === 0 && options.length === 0) return null;

  const setOptions = (
    fn: (draft: QuestionnaireAnswerOption[]) => void,
    merge = false,
  ) =>
    update(
      (d) => {
        d.answerOption ??= [];
        fn(d.answerOption);
        if (d.answerOption.length === 0) delete d.answerOption;
      },
      merge ? coalesce : undefined,
    );

  /** Change the option at `index`, if it still exists. */
  const setOption = (
    index: number,
    fn: (option: QuestionnaireAnswerOption) => void,
    merge = false,
  ) =>
    setOptions((list) => {
      const option = entryAt(list, index);
      if (option) fn(option);
    }, merge);

  /** Change the Coding of the option at `index`, creating it when missing. */
  const setOptionCoding = (index: number, fn: (coding: Coding) => void) =>
    setOption(
      index,
      (option) => {
        option.valueCoding ??= {};
        fn(option.valueCoding);
      },
      true,
    );

  // The item's type may have changed since the type was picked.
  const addType =
    [pickedType, presentType].find(
      (t) => t !== undefined && types.includes(t),
    ) ??
    types[0] ??
    "Coding";
  const newValue = () => {
    const value = defaultValueFor(addType);
    if (addType === "Coding" && system) (value as Coding).system = system;
    return value;
  };
  const addOption = () =>
    setOptions((list) => {
      list.push({ [`value${addType}`]: newValue() });
    });

  const convertToCodes = () => {
    let result: CodeConversion | undefined;
    store.update(
      (doc) => {
        result = convertStringOptionsToCodes(doc, uid);
      },
      { label: `Converted the options of ${name} to codes` },
    );
    setPickedType(undefined);
    if (result && result.options > 0)
      notify("success", describeConversion(result));
  };

  const moveToValueSet = () => {
    let moved: ValueSetMove | undefined;
    store.update(
      (doc) => {
        moved = moveOptionsToValueSet(doc, uid);
      },
      { label: `Moved the options of ${name} into a shared value set` },
    );
    if (!moved) return;
    const converted =
      moved.conversion.options > 0 ? " (text options became codes)" : "";
    const count = moved.options === 1 ? "1 option" : `${moved.options} options`;
    notify(
      "success",
      `Moved ${count} into the value set #${moved.id}${converted}. Other questions can pick it now.`,
    );
  };

  return (
    <Field
      label="Answer options"
      issues={issues.filter((i) => !/answerOption\[\d+\]/.test(i.path))}
      hint={
        item.type !== "choice" && item.type !== "open-choice" ?
          `Restricts the ${item.type} answer to these values`
        : undefined
      }
    >
      {hasStringOptions(item) && (
        <div className="anvil-callout anvil-callout-info">
          <span>
            Text options have no code: responses store the text itself, so
            rewording an option changes the answer.
          </span>
          <Button size="sm" onClick={convertToCodes}>
            Convert to codes
          </Button>
        </div>
      )}
      {options.some((o) => o.valueCoding) && (
        <div className="anvil-inline-field">
          <Label
            htmlFor={systemId}
            className="text-muted-foreground flex-none text-xs font-normal"
          >
            System
          </Label>
          <TextInput
            id={systemId}
            monospace
            placeholder={
              system === null ?
                "(differs between options)"
              : "code system URI for every option"
            }
            value={system ?? undefined}
            pattern={FHIR_PATTERNS.uri}
            onChange={(v) =>
              setOptions((list) => {
                for (const o of objectsOf<QuestionnaireAnswerOption>(list)) {
                  if (!o.valueCoding) continue;
                  if (v === undefined) delete o.valueCoding.system;
                  else o.valueCoding.system = v;
                }
              }, true)
            }
          />
        </div>
      )}
      <ReorderList
        className="anvil-option-list"
        count={options.length}
        onMove={(from, to) => setOptions((list) => moveInArray(list, from, to))}
      >
        {(reorder) =>
          options.map((option, i) => {
            const choice = getChoice(option, "value");
            const rowIssues = issues.filter((x) =>
              x.path.includes(`answerOption[${i}]`),
            );
            let valueEditor;
            if (choice?.type === "Coding") {
              const coding = choice.value as Coding | undefined;
              valueEditor = (
                <>
                  <TextInput
                    aria-label={`Option ${i + 1} code`}
                    placeholder="code"
                    monospace
                    value={coding?.code}
                    onChange={(v) =>
                      setOptionCoding(i, (c) => {
                        if (v === undefined) delete c.code;
                        else c.code = v;
                      })
                    }
                  />
                  <TextInput
                    aria-label={`Option ${i + 1} display`}
                    placeholder="display text"
                    value={coding?.display}
                    onChange={(v) =>
                      setOptionCoding(i, (c) => {
                        if (v === undefined) delete c.display;
                        else c.display = v;
                      })
                    }
                  />
                </>
              );
            } else if (choice) {
              valueEditor = (
                <ValueInput
                  aria-label={`Option ${i + 1}`}
                  type={choice.type}
                  value={choice.value}
                  onChange={(v, member) =>
                    setOption(
                      i,
                      (o) => {
                        if (member === undefined)
                          setChoice(o, "value", choice.type, v);
                        else applyValueEdit(o, choice.key, v, member);
                      },
                      true,
                    )
                  }
                />
              );
            } else {
              valueEditor = (
                <Button
                  size="sm"
                  aria-label={`Set the value of option ${i + 1}`}
                  onClick={() =>
                    setOption(i, (o) =>
                      setChoice(o, "value", addType, newValue()),
                    )
                  }
                >
                  Set value
                </Button>
              );
            }
            return (
              <li
                key={i}
                {...reorder.rowProps(i, "anvil-option")}
                data-flash-path={flashPath(uid, `answerOption[${i}]`)}
              >
                <div className="anvil-option-main">
                  <DragHandle
                    label={`Move option ${i + 1}`}
                    {...reorder.handleProps(i)}
                  />
                  {valueEditor}
                  <SideLabel
                    className="text-muted-foreground flex-none gap-1"
                    title="Initially selected"
                    label={<span className="text-xs">default</span>}
                  >
                    <Checkbox
                      checked={option.initialSelected === true}
                      onCheckedChange={(checked) =>
                        setOption(i, (o) => {
                          if (checked === true) o.initialSelected = true;
                          else delete o.initialSelected;
                        })
                      }
                    />
                  </SideLabel>
                  <div className="anvil-row-actions">
                    <IconButton
                      icon={Trash2}
                      label="Remove option"
                      onClick={() =>
                        setOptions((list) => {
                          list.splice(i, 1);
                        })
                      }
                    />
                  </div>
                </div>
                {choice?.type === "Coding" && system === null && (
                  <TextInput
                    aria-label={`Option ${i + 1} system`}
                    className="anvil-option-system"
                    monospace
                    placeholder="system"
                    value={(choice.value as Coding | undefined)?.system}
                    onChange={(v) =>
                      setOptionCoding(i, (c) => {
                        if (v === undefined) delete c.system;
                        else c.system = v;
                      })
                    }
                  />
                )}
                <IssueMessages issues={rowIssues} />
              </li>
            );
          })
        }
      </ReorderList>
      <div className="anvil-row anvil-row-wrap">
        <Button size="sm" icon={Plus} onClick={addOption}>
          Add option
        </Button>
        {types.length > 1 && (
          <Select
            aria-label="Type of new options"
            className="anvil-select-sm"
            value={addType}
            options={types.map((t) => ({ value: t, label: t }))}
            onChange={(t) => t && setPickedType(t)}
          />
        )}
        {canMoveOptionsToValueSet(item) && (
          <Button
            size="sm"
            variant="ghost"
            icon={Library}
            title="Put these options in a value set that other questions can use too"
            onClick={moveToValueSet}
          >
            Move to shared value set
          </Button>
        )}
      </div>
    </Field>
  );
};

export const AnswerValueSetField = ({
  item,
  uid,
  update,
  document,
}: ItemFieldProps) => {
  const id = useId();
  const { store } = useEditor();
  const local = resolveContained(document.root, item.answerValueSet);
  return (
    <Field
      label="Answer value set"
      htmlFor={id}
      hint={
        local ? undefined : (
          "The allowed answers, from a value set instead of a list of options"
        )
      }
      issues={useItemIssues(uid, "answerValueSet")}
    >
      <ValueSetPicker
        id={id}
        value={item.answerValueSet}
        onChange={(v) =>
          update(
            (d) => {
              if (v === undefined) delete d.answerValueSet;
              else d.answerValueSet = v;
            },
            { coalesce: `${uid}:answerValueSet` },
          )
        }
        onCreate={() =>
          store.update(
            (doc) => {
              const loc = findItem(doc, uid);
              if (!loc) return;
              loc.item.data.answerValueSet = localReference(
                addValueSet(doc, loc.item.data.linkId || "answers"),
              );
            },
            {
              label: `Created a value set for ${itemName({ uid, data: item, children: [] })}`,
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

export const InitialValuesField = ({ item, uid, update }: ItemFieldProps) => {
  const { registry } = useEditor();
  const doc = useDocument();
  const types = allowedInitialTypes(item.type).filter((t) =>
    registry.offersValueType(t, doc.root),
  );
  const initial = item.initial ?? [];
  const issues = useItemIssues(uid, "initial");
  const [newType, setNewType] = useState<ValueType | undefined>(types[0]);
  const hasOptions = (item.answerOption?.length ?? 0) > 0;
  if (types.length === 0 && initial.length === 0) return null;
  const canAdd = !hasOptions && (initial.length === 0 || item.repeats === true);
  const addType = newType && types.includes(newType) ? newType : types[0];

  return (
    <Field
      label={item.repeats ? "Initial values" : "Initial value"}
      issues={issues}
      hint={
        hasOptions ?
          'This item has answer options: tick "default" on an option to preselect it.'
        : undefined
      }
    >
      {initial.map((init, i) => {
        const key = choiceKeys(init, "value")[0];
        const type = key?.slice(5);
        return (
          <div
            key={i}
            className="anvil-row"
            data-flash-path={flashPath(uid, `initial[${i}]`)}
          >
            {key && type ?
              <ValueInput
                aria-label={`Initial value ${i + 1}`}
                type={type}
                value={init[key]}
                onChange={(v, member) =>
                  update(
                    (d) => {
                      const value = d.initial?.[i];
                      if (!value) return;
                      if (member === undefined)
                        setChoice(value, "value", type, v);
                      else applyValueEdit(value, key, v, member);
                    },
                    { coalesce: `${uid}:initial:${i}` },
                  )
                }
              />
            : <span className="anvil-muted">No value</span>}
            <IconButton
              icon={Trash2}
              label="Remove initial value"
              onClick={() =>
                update((d) => {
                  if (!d.initial) return;
                  d.initial.splice(i, 1);
                  if (d.initial.length === 0) delete d.initial;
                })
              }
            />
          </div>
        );
      })}
      {canAdd && addType && (
        <div className="anvil-row">
          <Button
            size="sm"
            icon={Plus}
            onClick={() =>
              update((d) => {
                d.initial ??= [];
                d.initial.push({
                  [`value${addType}`]: defaultValueFor(addType),
                });
              })
            }
          >
            {initial.length === 0 ? "Set initial value" : "Add initial value"}
          </Button>
          {types.length > 1 && (
            <Select
              aria-label="Type of initial value"
              className="anvil-select-sm"
              value={addType}
              options={types.map((t) => ({ value: t, label: t }))}
              onChange={(t) => t && setNewType(t)}
            />
          )}
        </div>
      )}
    </Field>
  );
};
