//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

// Editor
export {
  AnvilEditor,
  defaultPlugins,
  Dialog,
  type AnvilEditorProps,
  type EditorView,
} from "./ui/AnvilEditor";
export {
  type ExternalIssues,
  type PreviewResultContext,
  type PreviewResultRenderer,
  type SidePanelDefinition,
} from "./host";
export {
  useDocument,
  useEditor,
  useEditorState,
  useItemIssues,
  useSelectedItem,
  useSelection,
  useValidation,
  type ConfirmOptions,
  type NoticeKind,
  type NoticeOptions,
  type ValidationResult,
} from "./store/context";

export {
  QuestionnaireOverview,
  type QuestionnaireOverviewProps,
} from "./ui/QuestionnaireOverview";

// Plugin API
export * from "./plugins/types";
export {
  extensionField,
  questionnaireExtensionField,
  type ExtensionFieldOptions,
  type ExtensionOption,
} from "./plugins/fields";
export {
  CodingListEditor,
  CORE_SECTIONS,
  corePlugin,
  ITEM_TYPE_CATEGORIES,
  ITEM_TYPE_ICONS,
  ITEM_TYPE_ORDER,
  ValueSetEditor,
  ValueSetPicker,
  ValueSetsField,
  type ValueSetPickerProps,
} from "./plugins/core";
export {
  createGroveQuestionnairePlugin,
  type GroveQuestionnaireAuthoringData,
} from "./plugins/grove";
export { standardExtensionsPlugin } from "./plugins/standard";

// Controls for plugin fields
export {
  BooleanSelect,
  Button,
  Checkbox,
  CodingInput,
  Field,
  IconButton,
  IssueMessages,
  JsonValueInput,
  NumberInput,
  Select,
  TextInput,
  ValueInput,
  type ButtonProps,
  type CheckboxProps,
  type FieldProps,
  type JsonValueInputProps,
  type NumberInputProps,
  type SelectOption,
  type SelectProps,
  type TextInputProps,
  type ValueInputProps,
} from "./ui/controls";
export * as editorActions from "./ui/actions";
export { flashPath } from "./ui/flash";
export {
  DragHandle,
  moveInArray,
  ReorderList,
  useReorder,
  type Reorder,
} from "./ui/reorder";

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
