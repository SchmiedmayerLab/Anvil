//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  attachmentSchema,
  codingSchema,
  decimalSchema,
  quantitySchema,
} from "@schmiedmayerlab/grove-fhir";
import type { ZodType } from "zod";
import type { ItemData } from "../document/model";
import {
  allowedEnableWhenAnswerTypes,
  ITEM_TYPE_VALUE_TYPE,
} from "../fhir/constants";
import type { QuestionnaireResponseItem } from "../fhir/types";
import { FHIR_PATTERNS } from "../fhir/values";
import { isObject } from "../json";
import type { PreviewAnswer } from "../plugins/types";
import {
  isValidPreviewIntegerValue,
  isValidPreviewTemporalValue,
} from "./comparison";
import type { PreviewOccurrence } from "./occurrences";
import { recordedTime } from "./startingAnswers";

type ResponseAnswer = NonNullable<QuestionnaireResponseItem["answer"]>[number];

const isWireString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && !value.includes("\0");

const isWireUri = (value: unknown): value is string =>
  isWireString(value) &&
  value === value.trim() &&
  FHIR_PATTERNS.uri.test(value);

const isWireCode = (value: unknown): value is string =>
  isWireString(value) &&
  value === value.trim() &&
  FHIR_PATTERNS.code.test(value);

const parseProjected = <T extends object>(
  schema: ZodType<T>,
  value: unknown,
  fields: readonly string[],
): T | undefined => {
  if (!isObject(value)) return undefined;
  const projected = Object.fromEntries(
    fields
      .filter((key) => Object.hasOwn(value, key))
      .map((key) => [key, value[key]]),
  );
  if (
    Object.values(projected).some(
      (entry) => typeof entry === "string" && entry.includes("\0"),
    )
  )
    return undefined;
  const result = schema.safeParse(projected);
  return result.success ? result.data : undefined;
};

const identityCodingSchema = codingSchema.refine(
  ({ system, code }) =>
    isWireCode(code) && (system === undefined || isWireUri(system)),
);
const measuredQuantitySchema = quantitySchema.refine(
  ({ value, code, system }) =>
    value !== undefined && (code === undefined || isWireUri(system)),
);
const contentAttachmentSchema = attachmentSchema.refine(
  ({ data, url, contentType }) =>
    data === undefined ?
      isWireUri(url)
    : isWireString(data) && isWireCode(contentType),
);

/** A Quantity whose unit code has no system, with the code as unit text instead. */
const textUnit = (value: Record<string, unknown>) => {
  const quantity: Record<string, unknown> = {
    ...value,
    unit: value.unit ?? value.code,
  };
  delete quantity.code;
  return quantity;
};

const complexAnswer = (
  type: "Coding" | "Quantity" | "Attachment",
  value: unknown,
): ResponseAnswer | undefined => {
  switch (type) {
    case "Coding": {
      const coding = parseProjected(identityCodingSchema, value, [
        "system",
        "version",
        "code",
        "userSelected",
      ]);
      return coding ? { valueCoding: coding } : undefined;
    }
    case "Quantity": {
      // As in Grove, a unit code without a system is exported as unit text.
      const recorded: unknown =
        (
          isObject(value) &&
          value.system === undefined &&
          typeof value.code === "string"
        ) ?
          textUnit(value)
        : value;
      const quantity = parseProjected(measuredQuantitySchema, recorded, [
        "value",
        "comparator",
        "unit",
        "system",
        "code",
      ]);
      return quantity ? { valueQuantity: quantity } : undefined;
    }
    case "Attachment": {
      const attachment = parseProjected(contentAttachmentSchema, value, [
        "contentType",
        "language",
        "data",
        "url",
        "size",
        "hash",
        "title",
        "creation",
      ]);
      return attachment ? { valueAttachment: attachment } : undefined;
    }
  }
};

/** Whether the question can have an answer of this type: its own type, or one of its options' types. */
const takesAnswerType = (item: ItemData, type: string): boolean =>
  item.type === "choice" || item.type === "open-choice" ?
    allowedEnableWhenAnswerTypes(item).some((allowed) => allowed === type)
  : type === ITEM_TYPE_VALUE_TYPE[item.type];

const responseAnswer = (
  item: ItemData,
  { type, value }: PreviewAnswer,
): ResponseAnswer | undefined => {
  if (!takesAnswerType(item, type)) return undefined;

  switch (type) {
    case "Boolean":
      return typeof value === "boolean" ? { valueBoolean: value } : undefined;
    case "Decimal": {
      const result = decimalSchema.safeParse(value);
      return result.success ? { valueDecimal: result.data } : undefined;
    }
    case "Integer":
      return isValidPreviewIntegerValue(value) ?
          { valueInteger: value }
        : undefined;
    case "Date":
    case "DateTime":
    case "Time":
      return isValidPreviewTemporalValue(type, value) ?
          {
            // The answer of a time option is the time Grove records for it.
            [`value${type}`]:
              type === "Time" && item.type !== "time" ?
                recordedTime(value)
              : value,
          }
        : undefined;
    case "String":
      return isWireString(value) ? { valueString: value } : undefined;
    case "Uri":
      return isWireUri(value) ? { valueUri: value } : undefined;
    case "Coding":
    case "Quantity":
    case "Attachment":
      return complexAnswer(type, value);
    default:
      return undefined;
  }
};

/** Serializes partial response items with the active answer scopes recorded by Preview. */
export const previewResponseItems = (
  roots: readonly PreviewOccurrence[],
): QuestionnaireResponseItem[] => {
  const itemFor = (
    occurrence: PreviewOccurrence,
  ): QuestionnaireResponseItem | undefined => {
    const {
      item: { data },
      state,
      answers,
      activeAnswerIndexes,
      children,
    } = occurrence;
    const { linkId, type } = data;
    if (state !== "enabled" || !linkId || type === "display") return undefined;
    if (type === "group") {
      const item = itemsFor(children);
      return item.length > 0 ? { linkId, item } : { linkId };
    }

    // Keep the original indexes until the child scopes have been attached.
    const scoped: Array<ResponseAnswer | undefined> = [];
    for (const index of activeAnswerIndexes) {
      const answer = answers[index];
      if (answer) scoped[index] = responseAnswer(data, answer);
    }
    for (const child of children) {
      const answer =
        child.answerIndex === undefined ? undefined : scoped[child.answerIndex];
      if (!answer) continue;
      const item = itemFor(child);
      if (item) {
        answer.item ??= [];
        answer.item.push(item);
      }
    }
    const answer = scoped.filter((entry) => entry !== undefined);
    return answer.length > 0 ? { linkId, answer } : undefined;
  };

  const itemsFor = (items: readonly PreviewOccurrence[]) =>
    items.map(itemFor).filter((item) => item !== undefined);
  return itemsFor(roots);
};
