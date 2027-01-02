//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type EditorDocument,
  type ItemData,
  type ItemField as CoreItemField,
  type ItemTemplate as CoreItemTemplate,
  type Plugin as CorePlugin,
  type PluginRegistry,
  type PreviewAnswer,
  type PreviewRenderer as CorePreviewRenderer,
  type QuestionnaireField as CoreQuestionnaireField,
  type RootData,
  type UpdateOptions,
} from "@schmiedmayerlab/anvil-core";
import { type Draft } from "immer";
import { type ComponentType } from "react";

/** Props every item field component receives. */
export interface ItemFieldProps {
  /** The selected item's own data (immutable; change it through `update`). */
  item: ItemData;
  uid: string;
  document: EditorDocument;
  /** Changes the item. The recipe mutates an immer draft. */
  update: (
    recipe: (draft: Draft<ItemData>) => void,
    options?: UpdateOptions,
  ) => void;
  registry: Registry;
}

/** Props every questionnaire-level field component receives. */
export interface QuestionnaireFieldProps {
  data: RootData;
  document: EditorDocument;
  update: (
    recipe: (draft: Draft<RootData>) => void,
    options?: UpdateOptions,
  ) => void;
  registry: Registry;
}

export interface PreviewItemProps {
  item: ItemData;
  /** The translation selected for Preview; absent for the source texts. */
  locale?: Intl.Locale;
  answers: PreviewAnswer[];
  setAnswers: (answers: PreviewAnswer[]) => void;
  /** DOM id to put on the main input so the label points at it. */
  inputId: string;
  disabled: boolean;
  registry: Registry;
  /** The whole document, for example to look up contained value sets. */
  document: EditorDocument;
}

/** The React component types of the editor's plugin slots. */
export interface ReactViews {
  itemField: ComponentType<ItemFieldProps>;
  questionnaireField: ComponentType<QuestionnaireFieldProps>;
  previewItem: ComponentType<PreviewItemProps>;
  icon: ComponentType<{ size?: number; className?: string }>;
}

/** A plugin for the React editor. */
export type Plugin = CorePlugin<ReactViews>;
export type ItemField = CoreItemField<ReactViews>;
export type QuestionnaireField = CoreQuestionnaireField<ReactViews>;
export type ItemTemplate = CoreItemTemplate<ReactViews>;
export type PreviewRenderer = CorePreviewRenderer<ReactViews>;
/** The merged plugins of one editor. */
export type Registry = PluginRegistry<ReactViews>;

/** Identity function that gives plugin objects full type checking and inference. */
export const definePlugin = (plugin: Plugin): Plugin => plugin;
