//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  allowedEnableWhenAnswerTypes,
  choiceKeys,
  copyJsonValue,
  defaultValueFor,
  type EditorDocument,
  type EditorItem,
  enableExpression,
  type EnableWhenOperator,
  findItem,
  flattenItems,
  formatValue,
  getChoice,
  isQuestionType,
  operatorsForAnswerType,
  type QuestionnaireEnableWhen,
  recordedTime,
  setChoice,
  valuesEqual,
  type ValueType,
} from "@schmiedmayerlab/anvil-core";
import { Plus, Trash2 } from "lucide-react";
import { useMemo } from "react";
import { useEditor, useItemIssues } from "../../store/context";
import {
  Button,
  Field,
  IconButton,
  IssueMessages,
  Select,
  ValueInput,
  applyValueEdit,
} from "../../ui/controls";
import { type ItemFieldProps } from "../types";
import { entriesOf, entryAt } from "./entries";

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
  const allowed = allowedEnableWhenAnswerTypes(target.data);
  // Prefer the type of the first option, which the new condition compares with.
  const optionType = getChoice(target.data.answerOption?.[0], "value")?.type as
    ValueType | undefined;
  return optionType && allowed.includes(optionType) ? optionType : allowed[0];
};

/** The option's value as a condition compares it; Grove records a time without trailing zeros. */
const comparedValue = (type: string, value: unknown): unknown => {
  if (type === "Time") return recordedTime(value);
  return typeof value === "object" && value !== null ?
      copyJsonValue(value)
    : value;
};

/** Read the option from the live draft so a copied Coding carries its exact JSON tokens. */
const setAnswerFromOption = (
  condition: QuestionnaireEnableWhen,
  type: string,
  option?: NonNullable<EditorItem["data"]["answerOption"]>[number],
) => {
  const choice = getChoice(option, "value");
  const value = choice?.type === type ? choice.value : defaultValueFor(type);
  setChoice(condition, "answer", type, comparedValue(type, value));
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
    recipe: (c: QuestionnaireEnableWhen, draft: EditorDocument) => void,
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
  const comparedType =
    condition.operator === "exists" ?
      expectedType
    : ((answer?.type as ValueType | undefined) ?? expectedType);
  // A question without comparable answers, such as an attachment, supports only "exists".
  const operators: readonly EnableWhenOperator[] =
    target && !expectedType ? ["exists"] : operatorsForAnswerType(comparedType);
  const options = target?.data.answerOption ?? [];

  const selectQuestion = (linkId: string | undefined) =>
    onChange((c, draft) => {
      c.question = linkId ?? "";
      const next = questions.find((q) => q.data.linkId === linkId);
      const type = answerTypeFor(next);
      if (c.operator === "exists") return;
      if (!type) {
        if (!next) return;
        c.operator = "exists";
        setChoice(c, "answer", "Boolean", true);
        return;
      }
      if (!operatorsForAnswerType(type).includes(c.operator)) c.operator = "=";
      const current = choiceKeys(c, "answer")[0]?.slice(6);
      if (current !== type)
        setAnswerFromOption(
          c,
          type,
          next && findItem(draft, next.uid)?.item.data.answerOption?.[0],
        );
    });

  const selectOperator = (op: EnableWhenOperator | undefined) =>
    onChange((c, draft) => {
      if (!op) return;
      const wasExists = c.operator === "exists";
      c.operator = op;
      if (op === "exists") setChoice(c, "answer", "Boolean", true);
      else if (wasExists && expectedType)
        setAnswerFromOption(
          c,
          expectedType,
          target && findItem(draft, target.uid)?.item.data.answerOption?.[0],
        );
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
        (answer.type === "Time" ?
          recordedTime(v.value) === answer.value
        : valuesEqual(answer.type, v.value, answer.value))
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
        options={options
          .map((o, i) => ({ choice: getChoice(o, "value"), i }))
          // A condition cannot compare with a Reference option.
          .filter(({ choice }) => choice?.type !== "Reference")
          .map(({ choice, i }) => ({
            value: String(i),
            label:
              formatValue(choice?.type, choice?.value) || `(option ${i + 1})`,
          }))}
        onChange={(v) => {
          if (v === undefined || !target) return;
          onChange((c, draft) => {
            const option = findItem(draft, target.uid)?.item.data
              .answerOption?.[Number(v)];
            const type = getChoice(option, "value")?.type;
            if (!type) return;
            setAnswerFromOption(c, type, option);
            if (!operatorsForAnswerType(type as ValueType).includes(c.operator))
              c.operator = "=";
          });
        }}
      />
    );
  } else if (answer) {
    answerInput = (
      <ValueInput
        aria-label="Answer"
        type={answer.type}
        value={answer.value}
        onChange={(v, member) =>
          onChange((c) => {
            if (member === undefined) setChoice(c, "answer", answer.type, v);
            else applyValueEdit(c, `answer${answer.type}`, v, member);
          }, true)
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
  const { store } = useEditor();
  const conditions = entriesOf<QuestionnaireEnableWhen>(item.enableWhen);
  const hasExpression = enableExpression(item) !== undefined;
  let hint: string | undefined;
  if (hasExpression)
    hint =
      "This item uses enableWhenExpression. Preview leaves its visibility unevaluated.";
  else if (conditions.length === 0)
    hint = "Always shown. Add a condition to show it only for some answers.";
  const issues = useItemIssues(uid);
  // The condition editor resolves a link ID to the first other question that has it.
  // Duplicate link IDs are invalid but editable, so the picker offers each link ID once,
  // for that question.
  const questions = useMemo(() => {
    const seen = new Set<string>();
    return flattenItems(document.items).filter((q) => {
      const { linkId } = q.data;
      if (q.uid === uid || !isQuestionType(q.data.type) || !linkId)
        return false;
      if (seen.has(linkId)) return false;
      seen.add(linkId);
      return true;
    });
  }, [document.items, uid]);
  const listIssues = issues.filter((i) => i.path.endsWith(".enableBehavior"));

  const add = () =>
    store.update((draft) => {
      const d = findItem(draft, uid)?.item.data;
      if (!d) return;
      const first = questions[0];
      const type = answerTypeFor(first);
      const condition: QuestionnaireEnableWhen = {
        question: first?.data.linkId ?? "",
        operator: type ? "=" : "exists",
      };
      if (type)
        setAnswerFromOption(
          condition,
          type,
          first && findItem(draft, first.uid)?.item.data.answerOption?.[0],
        );
      else setChoice(condition, "answer", "Boolean", true);
      d.enableWhen ??= [];
      d.enableWhen.push(condition);
      if (d.enableWhen.length > 1) d.enableBehavior ??= "all";
    });

  return (
    <Field label="Show this item when" issues={listIssues} hint={hint}>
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
              store.update(
                (draft) => {
                  const target = entryAt(
                    findItem(draft, uid)?.item.data.enableWhen,
                    i,
                  );
                  if (target) recipe(target, draft);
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
          disabled={hasExpression || questions.length === 0}
        >
          Add condition
        </Button>
      </div>
    </Field>
  );
};
