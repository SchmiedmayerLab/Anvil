//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { Draft } from "immer";
import type { ComponentType } from "react";
import type { EditorDocument, ItemData, RootData } from "../document/model";
import type { QuestionnaireItem, QuestionnaireItemType } from "../fhir/types";
import type { Validator } from "../validation/types";
import type { PluginRegistry } from "./registry";

/** Options for a document update. */
export interface UpdateOptions {
  /**
   * Updates that share a coalesce key and arrive within a second of each other
   * become one undo step. Text inputs pass a key so typing a word is one step.
   */
  coalesce?: string;
  /**
   * How the change reads in the undo / redo history, e.g. "Moved “Weight” up".
   * Without one, the history describes the change from what differs.
   */
  label?: string;
}

/** Props every item field component receives. */
export interface ItemFieldProps {
  /** The selected item's own data (immutable; change it through `update`). */
  item: ItemData;
  uid: string;
  document: EditorDocument;
  /** Change the item. The recipe mutates an immer draft. */
  update: (
    recipe: (draft: Draft<ItemData>) => void,
    options?: UpdateOptions,
  ) => void;
  registry: PluginRegistry;
}

/** Props every questionnaire-level field component receives. */
export interface QuestionnaireFieldProps {
  data: RootData;
  document: EditorDocument;
  update: (
    recipe: (draft: Draft<RootData>) => void,
    options?: UpdateOptions,
  ) => void;
  registry: PluginRegistry;
}

/** A group of fields in the inspector, e.g. "General" or "Appearance". */
export interface SectionDefinition {
  id: string;
  label: string;
  /** Sections sort by this; core sections use 10, 20, … 90. Default 100. */
  order?: number;
  target: "item" | "questionnaire";
  description?: string;
  /** Start collapsed. */
  collapsed?: boolean;
}

interface FieldBase {
  /** Unique id. A later plugin that registers the same id replaces the earlier field. */
  id: string;
  /** Section id to render in. */
  section: string;
  /** Fields sort by this inside a section. Default 100. */
  order?: number;
  /**
   * Extension URLs this field edits. The generic "Extensions" section hides
   * extensions with these URLs, so they are not edited in two places.
   */
  extensionUrls?: string[];
  /**
   * Elements of the item (or questionnaire) this field edits, e.g. `['text']`.
   * The field is highlighted when an undo or redo changes one of them.
   */
  elements?: string[];
}

export interface ItemField extends FieldBase {
  /** Show the field only for some items. Defaults to every item. */
  appliesTo?: (item: ItemData, document: EditorDocument) => boolean;
  component: ComponentType<ItemFieldProps>;
}

export interface QuestionnaireField extends FieldBase {
  appliesTo?: (data: RootData, document: EditorDocument) => boolean;
  component: ComponentType<QuestionnaireFieldProps>;
}

/** An entry in the "Add item" menu. */
export interface ItemTemplate {
  id: string;
  label: string;
  description?: string;
  icon?: ComponentType<{ size?: number; className?: string }>;
  /** Menu group, e.g. "Structure", "Questions". */
  category?: string;
  /** Sort order within the menu. Default 100. */
  order?: number;
  /**
   * Build the new item. `linkId` is a fresh unique linkId. The result may
   * contain nested `item`s; nested items without a linkId get one.
   */
  create: (ctx: { linkId: string }) => QuestionnaireItem;
  /**
   * Recognise items made from this template so the outline can label them
   * (e.g. an integer item with a slider control shows as "Slider").
   * Templates without `matches` never label items.
   */
  matches?: (item: ItemData) => boolean;
}

/** A code for the questionnaire-itemControl extension. */
export interface ItemControlDefinition {
  code: string;
  /** Code system. Default: http://hl7.org/fhir/questionnaire-item-control */
  system?: string;
  display: string;
  description?: string;
  /** Item types the control fits, or a predicate. */
  appliesTo: readonly QuestionnaireItemType[] | ((item: ItemData) => boolean);
}

/** Metadata about an extension, used to label it in the generic extensions list. */
export interface ExtensionDefinition {
  url: string;
  label: string;
  description?: string;
  /** Default `value[x]` type when adding it from the generic list, e.g. "Boolean". */
  valueType?: string;
  /** Where it can be added. Default: both. */
  context?: ReadonlyArray<"questionnaire" | "item">;
}

/** The current answers of one item in the preview. */
export interface PreviewAnswer {
  /** The `value[x]` suffix, e.g. "Coding" or "Integer". */
  type: string;
  value: unknown;
}

export interface PreviewItemProps {
  item: ItemData;
  answers: PreviewAnswer[];
  setAnswers: (answers: PreviewAnswer[]) => void;
  /** DOM id to put on the main input so the label points at it. */
  inputId: string;
  disabled: boolean;
  registry: PluginRegistry;
  /** The whole document, e.g. to look up value sets contained in the questionnaire. */
  document: EditorDocument;
}

/**
 * Renders an item in the preview. By default the component renders only the
 * answer control and the preview draws the label and nested items around it.
 */
export interface PreviewRenderer {
  id: string;
  matches: (item: ItemData) => boolean;
  component: ComponentType<PreviewItemProps>;
  /**
   * When true the component renders the whole item: no label and no nested
   * items are drawn around it. Return null to hide the item.
   */
  replacesItem?: boolean;
}

/**
 * A plugin extends the editor. Every part is optional. Plugins are applied
 * in order; for anything with an `id`, a later plugin replaces an earlier one.
 */
export interface AnvilPlugin {
  id: string;
  name?: string;
  sections?: SectionDefinition[];
  itemFields?: ItemField[];
  questionnaireFields?: QuestionnaireField[];
  itemTemplates?: ItemTemplate[];
  itemControls?: ItemControlDefinition[];
  extensions?: ExtensionDefinition[];
  validators?: Validator[];
  previewRenderers?: PreviewRenderer[];
}

/** Identity function that gives plugin objects full type checking and inference. */
export const definePlugin = (plugin: AnvilPlugin): AnvilPlugin => plugin;
