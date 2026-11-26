//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

// FHIR R4 types and helpers
export * from "./fhir/types";
export * from "./fhir/constants";
export * from "./fhir/values";
export * from "./fhir/extensions";
export * from "./fhir/valueSets";

// Editor document model, tree operations, import / export
export * from "./document/model";
export * from "./document/tree";
export * from "./document/io";
export * from "./document/codes";
export * from "./document/valueSets";
export * from "./document/diff";

// Validation
export * from "./validation";

// Plugin API
export * from "./plugins/types";
export {
  PluginRegistry,
  createRegistry,
  ITEM_CONTROL_SYSTEM,
} from "./plugins/registry";
export {
  extensionField,
  questionnaireExtensionField,
  type ExtensionFieldOptions,
  type ExtensionOption,
} from "./plugins/fields";
export {
  corePlugin,
  CORE_SECTIONS,
  ITEM_TYPE_ICONS,
  ITEM_TYPE_CATEGORIES,
  ITEM_TYPE_ORDER,
  CodingListEditor,
  ValueSetEditor,
  ValueSetPicker,
  ValueSetsField,
  type ValueSetPickerProps,
} from "./plugins/core";
export {
  standardExtensionsPlugin,
  STANDARD_EXTENSIONS,
  STANDARD_ITEM_CONTROLS,
  getItemControl,
  hasItemControl,
  COMMON_UCUM_UNITS,
  UCUM_SYSTEM,
  unitChoices,
} from "./plugins/standard";

// State
export {
  createEditorStore,
  type EditorState,
  type EditorStore,
  type HistoryMove,
  type HistoryStep,
} from "./store/store";
export {
  useEditor,
  useEditorState,
  useDocument,
  useSelection,
  useSelectedItem,
  useValidation,
  useItemIssues,
  type ValidationResult,
  type Notice,
  type NoticeOptions,
  type ConfirmOptions,
} from "./store/context";

// UI
export {
  AnvilEditor,
  defaultPlugins,
  type AnvilEditorProps,
} from "./ui/AnvilEditor";
export * from "./ui/controls";
export * as editorActions from "./ui/actions";
export { flashPath } from "./ui/flash";
export {
  DragHandle,
  moveInArray,
  ReorderList,
  useReorder,
  type Reorder,
} from "./ui/reorder";
export {
  ContextMenu,
  type ContextMenuProps,
  type MenuEntry,
} from "./ui/ContextMenu";

// Preview
export { Preview } from "./preview/Preview";
export {
  BooleanControl,
  ChoiceControl,
  DefaultControl,
  optionEntries,
  type ChoiceControlProps,
  type OptionEntry,
} from "./preview/controls";
export {
  computeEnabled,
  evaluateCondition,
  initialAnswers,
  isItemEnabled,
  type AnswerMap,
} from "./preview/logic";
