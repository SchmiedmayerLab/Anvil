//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

// FHIR types and helpers
export * from "./fhir/types";
export * from "./fhir/constants";
export * from "./fhir/values";
export * from "./fhir/extensions";
export * from "./fhir/valueSets";
export { isObject, preservesDecimal } from "./json";
export { copyJsonValue } from "./json/source";

// Document model, tree operations, import and export
export * from "./document/model";
export * from "./document/tree";
export * from "./document/io";
export * from "./document/codes";
export * from "./document/valueSets";
export * from "./document/diff";
export * from "./document/flow";
export * from "./document/translations";
export * from "./document/compare";

// Validation
export * from "./validation";

// Plugins
export * from "./plugins/types";
export {
  createRegistry,
  ITEM_CONTROL_SYSTEM,
  PluginRegistry,
} from "./plugins/registry";
export * from "./standard";
export { validateGroveQuestionnaire } from "./grove/validation";

// Store
export * from "./store/store";

// Enablement
export {
  isValidPreviewIntegerValue,
  isValidPreviewTemporalValue,
} from "./preview/comparison";
export {
  computeEnabled,
  enableExpression,
  hasUnevaluatedExpression,
  initialAnswers,
  initialAnswerMap,
  type AnswerMap,
  previewEnablement,
  previewOccurrences,
} from "./preview/logic";
export {
  initialAnswerEntries,
  type InitialAnswerEntry,
  omittedStartingValues,
  recordedTime,
} from "./preview/startingAnswers";

export {
  type PreviewEnablement,
  type PreviewInstance,
  type PreviewOccurrence,
  type PreviewOccurrenceAnswer,
  type PreviewOccurrenceCondition,
  type PreviewOccurrenceInput,
  type PreviewOccurrenceLocation,
} from "./preview/occurrences";
export { previewResponseItems } from "./preview/response";
