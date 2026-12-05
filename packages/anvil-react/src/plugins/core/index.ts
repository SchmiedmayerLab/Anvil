//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  isQuestionType,
  MAX_LENGTH_ITEM_TYPES,
  type SectionDefinition,
} from "@schmiedmayerlab/anvil-core";
import { definePlugin } from "../types";
import {
  AnswerOptionsField,
  answerOptionsApply,
  AnswerValueSetField,
  InitialValuesField,
} from "./answerFields";
import { EnableWhenField } from "./EnableWhenField";
import {
  DefinitionField,
  FlagsField,
  ItemCodeField,
  LinkIdField,
  MaxLengthField,
  PrefixField,
  TextField,
  TypeField,
} from "./generalFields";
import { metadataFields } from "./metadataFields";
import {
  ItemExtensionsField,
  ItemJsonField,
  QuestionnaireExtensionsField,
  QuestionnaireJsonField,
} from "./rawFields";
import { coreItemTemplates } from "./templates";
import { ValueSetsField } from "./valueSetFields";

export {
  ITEM_TYPE_CATEGORIES,
  ITEM_TYPE_ICONS,
  ITEM_TYPE_ORDER,
} from "./templates";
export { CodingListEditor } from "./generalFields";
export {
  ValueSetEditor,
  ValueSetPicker,
  ValueSetsField,
  type ValueSetPickerProps,
} from "./valueSetFields";

/** Section ids the core plugin defines. Plugins can put fields into these or define their own. */
export const CORE_SECTIONS = {
  general: "general",
  answers: "answers",
  logic: "logic",
  appearance: "appearance",
  constraints: "constraints",
  extensions: "extensions",
  advanced: "advanced",
  questionnaireIdentity: "q.identity",
  questionnairePublication: "q.publication",
  questionnaireContent: "q.content",
  questionnaireValueSets: "q.valueSets",
  questionnaireExtensions: "q.extensions",
  questionnaireAdvanced: "q.advanced",
} as const;

const sections: SectionDefinition[] = [
  { id: "general", label: "General", order: 10, target: "item" },
  { id: "answers", label: "Answers", order: 20, target: "item" },
  { id: "logic", label: "Conditions", order: 30, target: "item" },
  { id: "appearance", label: "Appearance", order: 40, target: "item" },
  { id: "constraints", label: "Constraints", order: 50, target: "item" },
  { id: "extensions", label: "Extensions", order: 80, target: "item" },
  {
    id: "advanced",
    label: "Advanced",
    order: 90,
    target: "item",
    collapsed: true,
  },
  { id: "q.identity", label: "Identity", order: 10, target: "questionnaire" },
  {
    id: "q.publication",
    label: "Publication",
    order: 20,
    target: "questionnaire",
  },
  { id: "q.content", label: "Content", order: 30, target: "questionnaire" },
  {
    id: "q.valueSets",
    label: "Value sets",
    order: 40,
    target: "questionnaire",
  },
  {
    id: "q.extensions",
    label: "Extensions",
    order: 80,
    target: "questionnaire",
  },
  {
    id: "q.advanced",
    label: "Advanced",
    order: 90,
    target: "questionnaire",
    collapsed: true,
  },
];

/**
 * The FHIR R4 Questionnaire elements themselves: every inspector field for
 * core elements, the "Add item" entries for the 16 item types, and the
 * generic extension and JSON editors. Always included.
 */
export const corePlugin = definePlugin({
  id: "anvil.core",
  name: "FHIR R4 Questionnaire",
  sections,
  itemTemplates: coreItemTemplates,
  itemFields: [
    {
      id: "core.linkId",
      section: "general",
      order: 10,
      elements: ["linkId"],
      component: LinkIdField,
    },
    {
      id: "core.type",
      section: "general",
      order: 20,
      elements: ["type"],
      component: TypeField,
    },
    {
      id: "core.text",
      section: "general",
      order: 30,
      elements: ["text"],
      component: TextField,
    },
    {
      id: "core.prefix",
      section: "general",
      order: 40,
      elements: ["prefix"],
      component: PrefixField,
    },
    {
      id: "core.flags",
      section: "general",
      order: 50,
      elements: ["required", "repeats", "readOnly"],
      appliesTo: (item) => item.type !== "display",
      component: FlagsField,
    },
    {
      id: "core.maxLength",
      section: "constraints",
      order: 10,
      elements: ["maxLength"],
      appliesTo: (item) =>
        MAX_LENGTH_ITEM_TYPES.includes(item.type) ||
        item.maxLength !== undefined,
      component: MaxLengthField,
    },
    {
      id: "core.code",
      section: "general",
      order: 60,
      elements: ["code"],
      appliesTo: (item) => item.type !== "display" || !!item.code,
      component: ItemCodeField,
    },
    {
      id: "core.definition",
      section: "general",
      order: 70,
      elements: ["definition"],
      component: DefinitionField,
    },
    {
      id: "core.answerOption",
      section: "answers",
      order: 10,
      elements: ["answerOption"],
      appliesTo: answerOptionsApply,
      component: AnswerOptionsField,
    },
    {
      id: "core.answerValueSet",
      section: "answers",
      order: 20,
      elements: ["answerValueSet"],
      appliesTo: (item) =>
        item.type === "choice" ||
        item.type === "open-choice" ||
        item.answerValueSet !== undefined,
      component: AnswerValueSetField,
    },
    {
      id: "core.initial",
      section: "answers",
      order: 30,
      elements: ["initial"],
      appliesTo: (item) =>
        isQuestionType(item.type) || item.initial !== undefined,
      component: InitialValuesField,
    },
    {
      id: "core.enableWhen",
      section: "logic",
      order: 10,
      elements: ["enableWhen", "enableBehavior"],
      component: EnableWhenField,
    },
    {
      id: "core.extensions",
      section: "extensions",
      order: 1000,
      elements: ["extension", "modifierExtension"],
      component: ItemExtensionsField,
    },
    {
      id: "core.json",
      section: "advanced",
      order: 1000,
      component: ItemJsonField,
    },
  ],
  questionnaireFields: [
    ...metadataFields,
    {
      id: "core.q.valueSets",
      section: "q.valueSets",
      order: 10,
      elements: ["contained"],
      component: ValueSetsField,
    },
    {
      id: "core.q.extensions",
      section: "q.extensions",
      order: 1000,
      elements: ["extension", "modifierExtension"],
      component: QuestionnaireExtensionsField,
    },
    {
      id: "core.q.json",
      section: "q.advanced",
      order: 1000,
      component: QuestionnaireJsonField,
    },
  ],
});
