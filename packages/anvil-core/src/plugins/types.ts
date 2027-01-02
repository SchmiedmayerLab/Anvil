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
  type RootData,
} from "../document/model";
import {
  type QuestionnaireItem,
  type QuestionnaireItemType,
  type ValueType,
} from "../fhir/types";
import { type Validator } from "../validation/types";

/**
 * The component types a UI layer plugs into the editor. The core package
 * leaves them open; `@schmiedmayerlab/anvil-react` sets them to React
 * component types.
 */
export interface Views {
  itemField: unknown;
  questionnaireField: unknown;
  previewItem: unknown;
  icon: unknown;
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

export interface ItemField<V extends Views = Views> extends FieldBase {
  /** Show the field only for some items. Defaults to every item. */
  appliesTo?: (item: ItemData, document: EditorDocument) => boolean;
  component: V["itemField"];
}

export interface QuestionnaireField<V extends Views = Views> extends FieldBase {
  appliesTo?: (data: RootData, document: EditorDocument) => boolean;
  component: V["questionnaireField"];
}

/** An entry in the "Add item" menu. */
export interface ItemTemplate<V extends Views = Views> {
  id: string;
  label: string;
  description?: string;
  icon?: V["icon"];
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
  /**
   * The JSON spelling of a decimal, or of a Quantity's value, where the source holds digits a
   * JavaScript number cannot, such as `80.00000000000000001`.
   */
  text?: string;
}

/**
 * Renders an item in the preview. By default the component renders only the
 * answer control and the preview draws the label and nested items around it.
 */
export interface PreviewRenderer<V extends Views = Views> {
  id: string;
  matches: (item: ItemData) => boolean;
  component: V["previewItem"];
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
export interface Plugin<V extends Views = Views> {
  id: string;
  name?: string;
  sections?: SectionDefinition[];
  itemFields?: Array<ItemField<V>>;
  questionnaireFields?: Array<QuestionnaireField<V>>;
  itemTemplates?: Array<ItemTemplate<V>>;
  itemControls?: ItemControlDefinition[];
  extensions?: ExtensionDefinition[];
  validators?: Validator[];
  /**
   * Item types the plugin does not let a questionnaire use, decided by its root data, such as its
   * profile; the editor stops offering them.
   */
  refusesItemType?: (type: QuestionnaireItemType, root: RootData) => boolean;
  /**
   * `value[x]` types, such as `Reference`, the plugin does not let a questionnaire use for answer
   * options and initial values; the editor stops offering them.
   */
  refusesValueType?: (type: ValueType, root: RootData) => boolean;
  previewRenderers?: Array<PreviewRenderer<V>>;
}
