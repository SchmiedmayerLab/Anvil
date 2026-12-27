//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { objectsOf } from "../json";
import type {
  EnableWhenOperator,
  QuestionnaireAnswerOption,
  QuestionnaireItem,
  QuestionnaireItemType,
  ValueType,
} from "./types";
import { getChoice } from "./values";

export const QUESTIONNAIRE_ITEM_TYPES: readonly QuestionnaireItemType[] = [
  "group",
  "display",
  "boolean",
  "decimal",
  "integer",
  "date",
  "dateTime",
  "time",
  "string",
  "text",
  "url",
  "choice",
  "open-choice",
  "attachment",
  "reference",
  "quantity",
];

export const ITEM_TYPE_LABELS: Record<QuestionnaireItemType, string> = {
  group: "Group",
  display: "Display",
  boolean: "Boolean",
  decimal: "Decimal",
  integer: "Integer",
  date: "Date",
  dateTime: "Date & time",
  time: "Time",
  string: "String",
  text: "Text",
  url: "URL",
  choice: "Choice",
  "open-choice": "Open choice",
  attachment: "Attachment",
  reference: "Reference",
  quantity: "Quantity",
};

export const PUBLICATION_STATUSES = [
  "draft",
  "active",
  "retired",
  "unknown",
] as const;

export const ENABLE_WHEN_OPERATORS: readonly EnableWhenOperator[] = [
  "exists",
  "=",
  "!=",
  ">",
  "<",
  ">=",
  "<=",
];

/** Items that carry an answer (everything except `group` and `display`). */
export const isQuestionType = (type: string | undefined): boolean =>
  type !== undefined &&
  type !== "group" &&
  type !== "display" &&
  isItemType(type);

export const isItemType = (type: unknown): type is QuestionnaireItemType =>
  typeof type === "string" &&
  (QUESTIONNAIRE_ITEM_TYPES as readonly string[]).includes(type);

/** que-5: the item types that may carry `answerOption` or `answerValueSet`. */
export const ANSWER_LIST_ITEM_TYPES: readonly QuestionnaireItemType[] = [
  "choice",
  "open-choice",
  "decimal",
  "integer",
  "date",
  "dateTime",
  "time",
  "string",
  "quantity",
];

/** que-10: the item types that may carry `maxLength`. */
export const MAX_LENGTH_ITEM_TYPES: readonly QuestionnaireItemType[] = [
  "boolean",
  "decimal",
  "integer",
  "string",
  "text",
  "url",
  "open-choice",
];

/** The `answerOption.value[x]` types R4 allows. */
export const ANSWER_OPTION_VALUE_TYPES: readonly ValueType[] = [
  "Coding",
  "String",
  "Integer",
  "Date",
  "Time",
  "Reference",
];

/** The `enableWhen.answer[x]` types R4 allows. */
export const ENABLE_WHEN_ANSWER_TYPES: readonly ValueType[] = [
  "Boolean",
  "Decimal",
  "Integer",
  "Date",
  "DateTime",
  "Time",
  "String",
  "Coding",
  "Quantity",
  "Reference",
];

/** The `initial.value[x]` types R4 allows. */
export const INITIAL_VALUE_TYPES: readonly ValueType[] = [
  "Boolean",
  "Decimal",
  "Integer",
  "Date",
  "DateTime",
  "Time",
  "String",
  "Uri",
  "Attachment",
  "Coding",
  "Quantity",
  "Reference",
];

/**
 * The `initial.value[x]` type an item's answers use. `choice` and
 * `open-choice` can also use `String` (open-choice free text) and the other
 * answerOption types; this table gives the default.
 */
export const ITEM_TYPE_VALUE_TYPE: Partial<
  Record<QuestionnaireItemType, ValueType>
> = {
  boolean: "Boolean",
  decimal: "Decimal",
  integer: "Integer",
  date: "Date",
  dateTime: "DateTime",
  time: "Time",
  string: "String",
  text: "String",
  url: "Uri",
  choice: "Coding",
  "open-choice": "Coding",
  attachment: "Attachment",
  reference: "Reference",
  quantity: "Quantity",
};

/** The initial value types each item type accepts. */
export const allowedInitialTypes = (
  type: QuestionnaireItemType,
): ValueType[] => {
  switch (type) {
    case "choice":
      return ["Coding", "String", "Integer", "Date", "Time", "Reference"];
    case "open-choice":
      return ["Coding", "String", "Integer", "Date", "Time", "Reference"];
    case "group":
    case "display":
      return [];
    default: {
      const t = ITEM_TYPE_VALUE_TYPE[type];
      return t ? [t] : [];
    }
  }
};

/** The option types a choice question's answers and conditions can have; a reference adds none. */
const CHOICE_ANSWER_TYPES: readonly ValueType[] = [
  "Coding",
  "String",
  "Integer",
  "Date",
  "Time",
];

/**
 * The answer types of a choice or open-choice question: those its options use, Coding for a value
 * set or without either, and String for the free text of an open-choice question.
 */
const choiceAnswerTypes = (question: Question): ValueType[] => {
  const used = new Set(
    objectsOf<QuestionnaireAnswerOption>(question.answerOption).flatMap(
      (option) => getChoice(option, "value")?.type ?? [],
    ),
  );
  if (question.answerValueSet || used.size === 0) used.add("Coding");
  if (question.type === "open-choice") used.add("String");
  return CHOICE_ANSWER_TYPES.filter((type) => used.has(type));
};

type Question = Pick<
  QuestionnaireItem,
  "type" | "answerOption" | "answerValueSet"
>;

/**
 * The `enableWhen.answer[x]` types a condition on the given question compares with, as the Grove
 * FHIR guide compares them: those of the question's answers, with the integers and decimals of
 * number questions together. A condition of another type has no outcome.
 */
export const allowedEnableWhenAnswerTypes = (
  question: Question,
): ValueType[] => {
  switch (question.type) {
    case "boolean":
      return ["Boolean"];
    case "decimal":
      return ["Decimal", "Integer"];
    case "integer":
      return ["Integer", "Decimal"];
    case "date":
      return ["Date"];
    case "dateTime":
      return ["DateTime"];
    case "time":
      return ["Time"];
    case "string":
    case "text":
      return ["String"];
    case "choice":
    case "open-choice":
      return choiceAnswerTypes(question);
    case "quantity":
      return ["Quantity"];
    default:
      return [];
  }
};

/** Operators that are meaningful for an answer type (ordering needs an ordered type). */
export const operatorsForAnswerType = (
  type: ValueType | undefined,
): EnableWhenOperator[] => {
  switch (type) {
    case "Decimal":
    case "Integer":
    case "Date":
    case "DateTime":
    case "Time":
    case "Quantity":
      return ["exists", "=", "!=", ">", "<", ">=", "<="];
    default:
      return ["exists", "=", "!="];
  }
};

/** Canonical JSON element order, used to keep exported files tidy and diffable. */
export const ELEMENT_ORDER = {
  Questionnaire: [
    "resourceType",
    "id",
    "meta",
    "implicitRules",
    "language",
    "text",
    "contained",
    "extension",
    "modifierExtension",
    "url",
    "identifier",
    "version",
    "name",
    "title",
    "derivedFrom",
    "status",
    "experimental",
    "subjectType",
    "date",
    "publisher",
    "contact",
    "description",
    "useContext",
    "jurisdiction",
    "purpose",
    "copyright",
    "approvalDate",
    "lastReviewDate",
    "effectivePeriod",
    "code",
    "item",
  ],
  item: [
    "id",
    "extension",
    "modifierExtension",
    "linkId",
    "definition",
    "code",
    "prefix",
    "text",
    "type",
    "enableWhen",
    "enableBehavior",
    "required",
    "repeats",
    "readOnly",
    "maxLength",
    "answerValueSet",
    "answerOption",
    "initial",
    "item",
  ],
  enableWhen: [
    "id",
    "extension",
    "modifierExtension",
    "question",
    "operator",
    "answer",
  ],
  answerOption: [
    "id",
    "extension",
    "modifierExtension",
    "value",
    "initialSelected",
  ],
  initial: ["id", "extension", "modifierExtension", "value"],
  Extension: ["url", "id", "extension", "value"],
  // Contained value sets
  ValueSet: [
    "resourceType",
    "id",
    "meta",
    "implicitRules",
    "language",
    "text",
    "contained",
    "extension",
    "modifierExtension",
    "url",
    "identifier",
    "version",
    "name",
    "title",
    "status",
    "experimental",
    "date",
    "publisher",
    "contact",
    "description",
    "useContext",
    "jurisdiction",
    "immutable",
    "purpose",
    "copyright",
    "compose",
    "expansion",
  ],
  ValueSetCompose: [
    "id",
    "extension",
    "modifierExtension",
    "lockedDate",
    "inactive",
    "include",
    "exclude",
  ],
  ValueSetInclude: [
    "id",
    "extension",
    "modifierExtension",
    "system",
    "version",
    "concept",
    "filter",
    "valueSet",
  ],
  ValueSetConcept: [
    "id",
    "extension",
    "modifierExtension",
    "code",
    "display",
    "designation",
  ],
} as const;
