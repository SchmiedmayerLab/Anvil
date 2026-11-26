//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { Plus, Trash2 } from "lucide-react";
import { useMemo } from "react";
import type { EditorItem } from "../../document/model";
import { flattenItems } from "../../document/tree";
import {
  allowedEnableWhenAnswerTypes,
  isQuestionType,
  operatorsForAnswerType,
} from "../../fhir/constants";
import type {
  EnableWhenOperator,
  QuestionnaireEnableWhen,
  ValueType,
} from "../../fhir/types";
import {
  choiceKeys,
  defaultValueFor,
  formatValue,
  getChoice,
  setChoice,
  valuesEqual,
} from "../../fhir/values";
import { useItemIssues } from "../../store/context";
import {
  Button,
  Field,
  IconButton,
  IssueMessages,
  Select,
  ValueInput,
} from "../../ui/controls";
import type { ItemFieldProps } from "../types";

const OPERATOR_LABELS: Record<EnableWhenOperator, string> = {
  exists: "is answered?",
  "=": "=",
  "!=": "≠",
  ">": ">",
  "<": "<",
  ">=": "≥",
  "<=": "≤",
};

/** At most 50 characters of `text`, with an ellipsis when it was cut. */
const shorten = (text: string): string =>
  text.length > 50 ? `${text.slice(0, 50)}…` : text;

const label = (item: EditorItem): string => {
  const text = item.data.text ? ` — ${shorten(item.data.text)}` : "";
  return `${item.data.linkId || "(no linkId)"}${text}`;
};

/** The answer type to use when comparing against a question. */
const answerTypeFor = (
  target: EditorItem | undefined,
): ValueType | undefined => {
  if (!target) return undefined;
  if (target.data.type === "choice" || target.data.type === "open-choice") {
    const optionType = getChoice(target.data.answerOption?.[0], "value")
      ?.type as ValueType | undefined;
    return optionType ?? "Coding";
  }
  return allowedEnableWhenAnswerTypes(target.data.type)[0];
};

const ConditionRow = ({
  condition,
  index,
  questions,
  issues,
  onChange,
  onRemove,
  flashPath,
}: {
  /** Marks the row for the undo / redo highlight. */
  flashPath?: string;
  condition: QuestionnaireEnableWhen;
  index: number;
  questions: EditorItem[];
  issues: ReturnType<typeof useItemIssues>;
  onChange: (
    recipe: (c: QuestionnaireEnableWhen) => void,
    coalesce?: boolean,
  ) => void;
  onRemove: () => void;
}) => {
  const target = questions.find((q) => q.data.linkId === condition.question);
  const answerKey = choiceKeys(condition, "answer")[0];
  const answer =
    answerKey ?
      { type: answerKey.slice(6), value: condition[answerKey] }
    : undefined;
  const expectedType = answerTypeFor(target);
  const operators = operatorsForAnswerType(
    condition.operator === "exists" ?
      expectedType
    : ((answer?.type as ValueType | undefined) ?? expectedType),
  );
  const options = target?.data.answerOption ?? [];

  const selectQuestion = (linkId: string | undefined) =>
    onChange((c) => {
      c.question = linkId ?? "";
      const next = questions.find((q) => q.data.linkId === linkId);
      const type = answerTypeFor(next);
      if (c.operator === "exists") return;
      if (!type || !operatorsForAnswerType(type).includes(c.operator))
        c.operator = "=";
      const current = choiceKeys(c, "answer")[0]?.slice(6);
      if (type && current !== type) {
        const firstOption = next?.data.answerOption?.[0];
        const optionValue =
          firstOption ? getChoice(firstOption, "value") : undefined;
        setChoice(
          c,
          "answer",
          type,
          optionValue?.type === type ?
            structuredClone(optionValue.value)
          : defaultValueFor(type),
        );
      }
    });

  const selectOperator = (op: EnableWhenOperator | undefined) =>
    onChange((c) => {
      if (!op) return;
      const wasExists = c.operator === "exists";
      c.operator = op;
      if (op === "exists") setChoice(c, "answer", "Boolean", true);
      else if (wasExists && expectedType)
        setChoice(c, "answer", expectedType, defaultValueFor(expectedType));
    });

  let answerInput;
  if (condition.operator === "exists") {
    answerInput = (
      <Select
        aria-label="Exists"
        value={condition.answerBoolean === false ? "false" : "true"}
        options={[
          { value: "true", label: "yes, answered" },
          { value: "false", label: "no, not answered" },
        ]}
        onChange={(v) =>
          onChange((c) => setChoice(c, "answer", "Boolean", v !== "false"))
        }
      />
    );
  } else if (options.length > 0 && answer) {
    const index = options.findIndex((o) => {
      const v = getChoice(o, "value");
      return (
        v?.type === answer.type &&
        valuesEqual(answer.type, v.value, answer.value)
      );
    });
    answerInput = (
      <Select
        aria-label="Answer"
        value={index >= 0 ? String(index) : undefined}
        emptyLabel={
          index < 0 ?
            `${formatValue(answer.type, answer.value) || "(choose)"} — not an option`
          : undefined
        }
        options={options.map((o, i) => {
          const v = getChoice(o, "value");
          return {
            value: String(i),
            label: formatValue(v?.type, v?.value) || `(option ${i + 1})`,
          };
        })}
        onChange={(v) => {
          const o =
            v === undefined ? undefined : (
              getChoice(options[Number(v)], "value")
            );
          if (o)
            onChange((c) =>
              setChoice(c, "answer", o.type, structuredClone(o.value)),
            );
        }}
      />
    );
  } else if (answer) {
    answerInput = (
      <ValueInput
        aria-label="Answer"
        type={answer.type}
        value={answer.value}
        onChange={(v) =>
          onChange((c) => setChoice(c, "answer", answer.type, v), true)
        }
      />
    );
  } else {
    answerInput = (
      <Button
        size="sm"
        disabled={!expectedType}
        onClick={() =>
          expectedType &&
          onChange((c) =>
            setChoice(c, "answer", expectedType, defaultValueFor(expectedType)),
          )
        }
      >
        Set answer
      </Button>
    );
  }

  return (
    <li className="anvil-condition" data-flash-path={flashPath}>
      <div className="anvil-condition-row">
        <Select
          aria-label={`Condition ${index + 1} question`}
          className="anvil-condition-question"
          value={condition.question || undefined}
          emptyLabel="(choose a question)"
          options={questions.map((q) => ({
            value: q.data.linkId,
            label: label(q),
          }))}
          onChange={selectQuestion}
        />
        <IconButton icon={Trash2} label="Remove condition" onClick={onRemove} />
      </div>
      <div className="anvil-condition-row">
        <Select
          aria-label={`Condition ${index + 1} operator`}
          className="anvil-condition-operator"
          value={condition.operator}
          options={operators.map((op) => ({
            value: op,
            label: OPERATOR_LABELS[op],
          }))}
          onChange={selectOperator}
        />
        <div className="anvil-condition-answer">{answerInput}</div>
      </div>
      <IssueMessages issues={issues} />
    </li>
  );
};

export const EnableWhenField = ({
  item,
  uid,
  document,
  update,
}: ItemFieldProps) => {
  const conditions = item.enableWhen ?? [];
  const issues = useItemIssues(uid);
  const questions = useMemo(
    () =>
      flattenItems(document.items).filter(
        (q) => q.uid !== uid && isQuestionType(q.data.type) && q.data.linkId,
      ),
    [document.items, uid],
  );
  const listIssues = issues.filter((i) => i.path.endsWith(".enableBehavior"));

  const add = () =>
    update((d) => {
      const first = questions[0];
      const type = answerTypeFor(first);
      const condition: QuestionnaireEnableWhen = {
        question: first?.data.linkId ?? "",
        operator: type ? "=" : "exists",
      };
      const firstOption = first?.data.answerOption?.[0];
      const optionValue =
        firstOption ? getChoice(firstOption, "value") : undefined;
      if (type)
        setChoice(
          condition,
          "answer",
          type,
          optionValue?.type === type ?
            structuredClone(optionValue.value)
          : defaultValueFor(type),
        );
      else setChoice(condition, "answer", "Boolean", true);
      d.enableWhen ??= [];
      d.enableWhen.push(condition);
      if (d.enableWhen.length > 1) d.enableBehavior ??= "all";
    });

  return (
    <Field
      label="Show this item when"
      issues={listIssues}
      hint={
        conditions.length === 0 ?
          "Always shown. Add a condition to show it only for some answers."
        : undefined
      }
    >
      {conditions.length > 1 && (
        <div className="anvil-inline-field">
          <Select
            aria-label="Combine conditions"
            value={item.enableBehavior}
            emptyLabel="(choose)"
            options={[
              { value: "all", label: "all conditions hold" },
              { value: "any", label: "any condition holds" },
            ]}
            onChange={(v) =>
              update((d) => {
                if (v === undefined) delete d.enableBehavior;
                else d.enableBehavior = v;
              })
            }
          />
        </div>
      )}
      <ol className="anvil-condition-list">
        {conditions.map((condition, i) => (
          <ConditionRow
            key={i}
            index={i}
            flashPath={`${uid}/enableWhen[${i}]`}
            condition={condition}
            questions={questions}
            issues={issues.filter((x) => x.path.includes(`.enableWhen[${i}]`))}
            onChange={(recipe, coalesce) =>
              update(
                (d) => {
                  const target = d.enableWhen?.[i];
                  if (target) recipe(target);
                },
                coalesce ? { coalesce: `${uid}:enableWhen:${i}` } : undefined,
              )
            }
            onRemove={() =>
              update((d) => {
                if (d.enableWhen) {
                  d.enableWhen.splice(i, 1);
                  if (d.enableWhen.length === 0) delete d.enableWhen;
                }
                if ((d.enableWhen?.length ?? 0) < 2) delete d.enableBehavior;
              })
            }
          />
        ))}
      </ol>
      <div>
        <Button
          size="sm"
          icon={Plus}
          onClick={add}
          disabled={questions.length === 0}
        >
          Add condition
        </Button>
      </div>
    </Field>
  );
};
