//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * The FHIR R4 types of a Questionnaire, taken from the schemas that
 * `@schmiedmayerlab/grove-fhir` validates with.
 *
 * Those schemas type FHIR JSON, where a required primitive such as `linkId`
 * may be carried by its `_linkId` element alone. The editor works with the
 * value itself, so the types below require it.
 *
 * Each type also admits members it does not name, because imported resources
 * can carry elements of later FHIR versions or mistakes, and the editor keeps
 * every element it does not edit through an import and export round trip.
 */

import {
  type questionnaireResponseSchema,
  type questionnaireSchema,
  type valueSetSchema,
} from "@schmiedmayerlab/grove-fhir";
import { type output } from "zod";

/** Members a type does not name, as they appear in imported JSON. */
type Unnamed = Record<string, unknown>;

type Open<T> = T & Unnamed;

type FhirQuestionnaire = output<typeof questionnaireSchema>;
type FhirItem = NonNullable<FhirQuestionnaire["item"]>[number];
type FhirValueSet = output<typeof valueSetSchema>;
type Entry<T> =
  NonNullable<T> extends ReadonlyArray<infer Element> ? Element : never;

export type Extension = Open<Entry<FhirItem["extension"]>>;
export type Coding = Open<Entry<FhirItem["code"]>>;
export type Quantity = Open<
  NonNullable<Entry<FhirItem["initial"]>["valueQuantity"]>
>;
export type Reference = Open<
  NonNullable<Entry<FhirItem["initial"]>["valueReference"]>
>;
export type Attachment = Open<
  NonNullable<Entry<FhirItem["initial"]>["valueAttachment"]>
>;
export type CodeableConcept = Open<Entry<FhirQuestionnaire["jurisdiction"]>>;
export type Identifier = Open<Entry<FhirQuestionnaire["identifier"]>>;
export type Period = Open<NonNullable<FhirQuestionnaire["effectivePeriod"]>>;
export type Meta = Open<NonNullable<FhirQuestionnaire["meta"]>>;
export type Narrative = Open<NonNullable<FhirQuestionnaire["text"]>>;
export type Expression = Open<NonNullable<Extension["valueExpression"]>>;

/** Any element: an id and extensions, plus members it does not name. */
export interface Element extends Unnamed {
  id?: string;
  extension?: Extension[];
}

export type PublicationStatus = NonNullable<FhirQuestionnaire["status"]>;
/** The item types an item can have. The published types also name the abstract `question`, which the schema refuses. */
export type QuestionnaireItemType = Exclude<
  NonNullable<FhirItem["type"]>,
  "question"
>;
export type EnableWhenOperator = NonNullable<
  Entry<FhirItem["enableWhen"]>["operator"]
>;

/** Replaces the Coding members of a type with the open Coding. */
type WithCoding<T, Key extends keyof T> = Open<
  Omit<T, Key> & Partial<Record<Key, Coding>>
>;

export type QuestionnaireEnableWhen = WithCoding<
  Entry<FhirItem["enableWhen"]>,
  "answerCoding"
> & { question: string; operator: EnableWhenOperator };
export type QuestionnaireAnswerOption = WithCoding<
  Entry<FhirItem["answerOption"]>,
  "valueCoding"
>;
export type QuestionnaireInitial = WithCoding<
  Entry<FhirItem["initial"]>,
  "valueCoding"
>;

/** A Questionnaire item's own elements, without its nested items. */
export type QuestionnaireItemFields = Open<
  Omit<
    FhirItem,
    | "item"
    | "linkId"
    | "type"
    | "enableWhen"
    | "answerOption"
    | "initial"
    | "code"
  > & {
    linkId: string;
    type: QuestionnaireItemType;
    code?: Coding[];
    enableWhen?: QuestionnaireEnableWhen[];
    answerOption?: QuestionnaireAnswerOption[];
    initial?: QuestionnaireInitial[];
    extension?: Extension[];
  }
>;

export type QuestionnaireItem = QuestionnaireItemFields & {
  item?: QuestionnaireItem[];
};

/** A Questionnaire's own elements, without its items. */
export type QuestionnaireFields = Open<
  Omit<FhirQuestionnaire, "item" | "contained" | "code" | "extension"> & {
    contained?: Array<Open<{ resourceType: string }>>;
    code?: Coding[];
    extension?: Extension[];
  }
>;

export type Questionnaire = QuestionnaireFields & {
  item?: QuestionnaireItem[];
};

/** One item of a FHIR R4 QuestionnaireResponse. */
export type QuestionnaireResponseItem = Entry<
  output<typeof questionnaireResponseSchema>["item"]
>;

/** A FHIR ValueSet, as grove-fhir types it. */
export type ValueSetResource = Open<FhirValueSet>;

/**
 * The FHIR data types a choice element (`value[x]`, `answer[x]`, `initial[x]`)
 * can take in a Questionnaire, by their `[x]` suffix.
 */
export type ValueType =
  | "Boolean"
  | "Decimal"
  | "Integer"
  | "Date"
  | "DateTime"
  | "Time"
  | "String"
  | "Uri"
  | "Coding"
  | "Quantity"
  | "Reference"
  | "Attachment";
