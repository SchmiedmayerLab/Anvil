//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import type { EditorDocument, ItemData, RootData } from "../document/model";
import type { QuestionnaireItemType, ValueType } from "../fhir/types";
import type { Validator } from "../validation/types";
import type {
  Plugin,
  Views,
  ExtensionDefinition,
  ItemControlDefinition,
  ItemField,
  ItemTemplate,
  PreviewRenderer,
  QuestionnaireField,
  SectionDefinition,
} from "./types";

export const ITEM_CONTROL_SYSTEM =
  "http://hl7.org/fhir/questionnaire-item-control";

/** Merge items by id; a later entry replaces an earlier one but keeps its position. */
const mergeById = <T extends { id: string }>(
  lists: Array<readonly T[] | undefined>,
): T[] => {
  const map = new Map<string, T>();
  for (const list of lists)
    for (const entry of list ?? []) map.set(entry.id, entry);
  return [...map.values()];
};

const byOrder = <T extends { order?: number }>(a: T, b: T) =>
  (a.order ?? 100) - (b.order ?? 100);

/**
 * The merged view of every plugin's contributions. Created once per editor
 * from the plugin list; read-only afterwards.
 */
export class PluginRegistry<V extends Views = Views> {
  readonly plugins: ReadonlyArray<Plugin<V>>;
  readonly sections: readonly SectionDefinition[];
  readonly itemFields: ReadonlyArray<ItemField<V>>;
  readonly questionnaireFields: ReadonlyArray<QuestionnaireField<V>>;
  readonly itemTemplates: ReadonlyArray<ItemTemplate<V>>;
  readonly itemControls: readonly ItemControlDefinition[];
  readonly extensions: ReadonlyMap<string, ExtensionDefinition>;
  readonly validators: ReadonlyArray<{ source: string; validate: Validator }>;
  /** Highest priority first: later plugins win. */
  readonly previewRenderers: ReadonlyArray<PreviewRenderer<V>>;

  constructor(plugins: ReadonlyArray<Plugin<V>>) {
    const seen = new Set<string>();
    for (const p of plugins) {
      if (seen.has(p.id))
        throw new Error(`Plugin "${p.id}" is registered twice`);
      seen.add(p.id);
    }
    this.plugins = plugins;
    this.sections = mergeById(plugins.map((p) => p.sections)).sort(byOrder);
    this.itemFields = mergeById(plugins.map((p) => p.itemFields)).sort(byOrder);
    this.questionnaireFields = mergeById(
      plugins.map((p) => p.questionnaireFields),
    ).sort(byOrder);
    this.itemTemplates = mergeById(plugins.map((p) => p.itemTemplates)).sort(
      byOrder,
    );

    const controls = new Map<string, ItemControlDefinition>();
    for (const p of plugins) {
      for (const c of p.itemControls ?? [])
        controls.set(`${c.system ?? ITEM_CONTROL_SYSTEM}|${c.code}`, c);
    }
    this.itemControls = [...controls.values()];

    const extensions = new Map<string, ExtensionDefinition>();
    for (const p of plugins)
      for (const extension of p.extensions ?? [])
        extensions.set(extension.url, extension);
    this.extensions = extensions;

    this.validators = plugins.flatMap((p) =>
      (p.validators ?? []).map((validate) => ({ source: p.id, validate })),
    );
    this.previewRenderers = mergeById(
      plugins.map((p) => p.previewRenderers),
    ).reverse();
  }

  sectionsFor(target: "item" | "questionnaire"): SectionDefinition[] {
    return this.sections.filter((s) => s.target === target);
  }

  itemFieldsFor(item: ItemData, document: EditorDocument): Array<ItemField<V>> {
    return this.itemFields.filter(
      (f) => !f.appliesTo || f.appliesTo(item, document),
    );
  }

  questionnaireFieldsFor(
    data: RootData,
    document: EditorDocument,
  ): Array<QuestionnaireField<V>> {
    return this.questionnaireFields.filter(
      (f) => !f.appliesTo || f.appliesTo(data, document),
    );
  }

  /** Item-control codes that fit an item. */
  itemControlsFor(item: ItemData): ItemControlDefinition[] {
    return this.itemControls.filter((c) =>
      typeof c.appliesTo === "function" ?
        c.appliesTo(item)
      : c.appliesTo.includes(item.type),
    );
  }

  findItemControl(
    system: string | undefined,
    code: string,
  ): ItemControlDefinition | undefined {
    return this.itemControls.find(
      (c) =>
        (c.system ?? ITEM_CONTROL_SYSTEM) === (system ?? ITEM_CONTROL_SYSTEM) &&
        c.code === code,
    );
  }

  /** Extension URLs that dedicated fields edit (and the generic list therefore hides). */
  managedExtensionUrls(target: "item" | "questionnaire"): Set<string> {
    const fields =
      target === "item" ? this.itemFields : this.questionnaireFields;
    return new Set(fields.flatMap((f) => f.extensionUrls ?? []));
  }

  /** Whether every plugin lets a questionnaire with `root` use `value[x]` of `type`. */
  offersValueType(type: ValueType, root: RootData): boolean {
    return !this.plugins.some((p) => p.refusesValueType?.(type, root));
  }

  /** Whether every plugin lets a questionnaire with `root` use items of `type`. */
  offersItemType(type: QuestionnaireItemType, root: RootData): boolean {
    return !this.plugins.some((p) => p.refusesItemType?.(type, root));
  }

  /** The item type each template creates. */
  private readonly templateTypes = new Map<string, QuestionnaireItemType>();

  /** The item templates whose items a questionnaire with `root` may use. */
  itemTemplatesFor(root: RootData): Array<ItemTemplate<V>> {
    return this.itemTemplates.filter((t) => {
      let type = this.templateTypes.get(t.id);
      if (type === undefined) {
        type = t.create({ linkId: "" }).type;
        this.templateTypes.set(t.id, type);
      }
      return this.offersItemType(type, root);
    });
  }

  /** The most specific template that recognises an item, if any. Later plugins win. */
  templateFor(item: ItemData): ItemTemplate<V> | undefined {
    return this.itemTemplates.findLast((t) => t.matches?.(item) === true);
  }

  previewRendererFor(item: ItemData): PreviewRenderer<V> | undefined {
    return this.previewRenderers.find((r) => r.matches(item));
  }
}

export const createRegistry = <V extends Views>(
  plugins: ReadonlyArray<Plugin<V>>,
): PluginRegistry<V> => new PluginRegistry(plugins);
