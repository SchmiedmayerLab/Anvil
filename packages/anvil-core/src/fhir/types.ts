//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

/**
 * TypeScript types for the parts of FHIR R4 (4.0.1) that a Questionnaire uses.
 *
 * Every interface carries an index signature so that elements this editor
 * does not model (or that come from a later FHIR version) survive an
 * import/export round trip untouched.
 */

export interface Element {
  id?: string;
  extension?: Extension[];
  [key: string]: unknown;
}

export interface BackboneElement extends Element {
  modifierExtension?: Extension[];
}

export interface Coding extends Element {
  system?: string;
  version?: string;
  code?: string;
  display?: string;
  userSelected?: boolean;
}

export interface CodeableConcept extends Element {
  coding?: Coding[];
  text?: string;
}

export interface Quantity extends Element {
  value?: number;
  comparator?: "<" | "<=" | ">=" | ">";
  unit?: string;
  system?: string;
  code?: string;
}

export interface Reference extends Element {
  reference?: string;
  type?: string;
  identifier?: Identifier;
  display?: string;
}

export interface Attachment extends Element {
  contentType?: string;
  language?: string;
  data?: string;
  url?: string;
  size?: number;
  hash?: string;
  title?: string;
  creation?: string;
}

export interface Identifier extends Element {
  use?: "usual" | "official" | "temp" | "secondary" | "old";
  type?: CodeableConcept;
  system?: string;
  value?: string;
}

export interface Period extends Element {
  start?: string;
  end?: string;
}

export interface Meta extends Element {
  versionId?: string;
  lastUpdated?: string;
  source?: string;
  profile?: string[];
  security?: Coding[];
  tag?: Coding[];
}

export interface Narrative extends Element {
  status: "generated" | "extensions" | "additional" | "empty";
  div: string;
}

export interface Expression extends Element {
  description?: string;
  name?: string;
  language: string;
  expression?: string;
  reference?: string;
}

/** An extension. `value[x]` is open-ended: any `valueFoo` key is allowed. */
export interface Extension extends Element {
  url: string;
  valueBoolean?: boolean;
  valueInteger?: number;
  valueDecimal?: number;
  valueString?: string;
  valueCode?: string;
  valueUri?: string;
  valueUrl?: string;
  valueCanonical?: string;
  valueMarkdown?: string;
  valueDate?: string;
  valueDateTime?: string;
  valueTime?: string;
  valueCoding?: Coding;
  valueCodeableConcept?: CodeableConcept;
  valueQuantity?: Quantity;
  valueReference?: Reference;
  valueExpression?: Expression;
  valueAttachment?: Attachment;
}

export type PublicationStatus = "draft" | "active" | "retired" | "unknown";

export type QuestionnaireItemType =
  | "group"
  | "display"
  | "boolean"
  | "decimal"
  | "integer"
  | "date"
  | "dateTime"
  | "time"
  | "string"
  | "text"
  | "url"
  | "choice"
  | "open-choice"
  | "attachment"
  | "reference"
  | "quantity";

export type EnableWhenOperator =
  "exists" | "=" | "!=" | ">" | "<" | ">=" | "<=";

export interface QuestionnaireEnableWhen extends BackboneElement {
  question: string;
  operator: EnableWhenOperator;
  answerBoolean?: boolean;
  answerDecimal?: number;
  answerInteger?: number;
  answerDate?: string;
  answerDateTime?: string;
  answerTime?: string;
  answerString?: string;
  answerCoding?: Coding;
  answerQuantity?: Quantity;
  answerReference?: Reference;
}

export interface QuestionnaireAnswerOption extends BackboneElement {
  valueInteger?: number;
  valueDate?: string;
  valueTime?: string;
  valueString?: string;
  valueCoding?: Coding;
  valueReference?: Reference;
  initialSelected?: boolean;
}

export interface QuestionnaireInitial extends BackboneElement {
  valueBoolean?: boolean;
  valueDecimal?: number;
  valueInteger?: number;
  valueDate?: string;
  valueDateTime?: string;
  valueTime?: string;
  valueString?: string;
  valueUri?: string;
  valueAttachment?: Attachment;
  valueCoding?: Coding;
  valueQuantity?: Quantity;
  valueReference?: Reference;
}

/** A Questionnaire item's own elements, without its nested items. */
export interface QuestionnaireItemFields extends BackboneElement {
  linkId: string;
  definition?: string;
  code?: Coding[];
  prefix?: string;
  text?: string;
  type: QuestionnaireItemType;
  enableWhen?: QuestionnaireEnableWhen[];
  enableBehavior?: "all" | "any";
  required?: boolean;
  repeats?: boolean;
  readOnly?: boolean;
  maxLength?: number;
  answerValueSet?: string;
  answerOption?: QuestionnaireAnswerOption[];
  initial?: QuestionnaireInitial[];
}

export interface QuestionnaireItem extends QuestionnaireItemFields {
  item?: QuestionnaireItem[];
}

/** A Questionnaire's own elements, without its items. */
export interface QuestionnaireFields extends Element {
  resourceType: "Questionnaire";
  meta?: Meta;
  implicitRules?: string;
  language?: string;
  text?: Narrative;
  contained?: Array<{ resourceType: string; [key: string]: unknown }>;
  modifierExtension?: Extension[];
  url?: string;
  identifier?: Identifier[];
  version?: string;
  name?: string;
  title?: string;
  derivedFrom?: string[];
  status: PublicationStatus;
  experimental?: boolean;
  subjectType?: string[];
  date?: string;
  publisher?: string;
  contact?: unknown[];
  description?: string;
  useContext?: unknown[];
  jurisdiction?: CodeableConcept[];
  purpose?: string;
  copyright?: string;
  approvalDate?: string;
  lastReviewDate?: string;
  effectivePeriod?: Period;
  code?: Coding[];
}

export interface Questionnaire extends QuestionnaireFields {
  item?: QuestionnaireItem[];
}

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
