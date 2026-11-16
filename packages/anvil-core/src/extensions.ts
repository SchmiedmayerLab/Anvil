import type { Coding, Extension, Questionnaire, QuestionnaireItem } from 'fhir/r4';
import type { ComponentType } from 'react';
import type { ItemPath } from './model';
import type { ValidationIssue } from './validation';

export const ITEM_CONTROL_URL = 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl';
export const ITEM_CONTROL_SYSTEM = 'http://hl7.org/fhir/questionnaire-item-control';

export interface ItemControlDefinition {
  system: string;
  code: string;
  label: string;
  /** Omit to offer this control on every item type. */
  itemTypes?: readonly QuestionnaireItem['type'][];
}

export interface ItemEditorContext {
  questionnaire: Questionnaire;
  item: QuestionnaireItem;
  path: ItemPath;
  /** Merge a patch into the current item; undefined removes an optional property. */
  onChange: (patch: Partial<QuestionnaireItem>) => void;
}

export interface QuestionnaireEditorContext {
  questionnaire: Questionnaire;
  onChange: (patch: Partial<Questionnaire>) => void;
}

export interface ItemEditorPanel {
  id: string;
  title: string;
  component: ComponentType<ItemEditorContext>;
  supports?: (item: QuestionnaireItem) => boolean;
}

export interface QuestionnaireEditorPanel {
  id: string;
  title: string;
  component: ComponentType<QuestionnaireEditorContext>;
}

export interface EditorPlugin {
  id: string;
  itemControls?: readonly ItemControlDefinition[];
  itemPanels?: readonly ItemEditorPanel[];
  questionnairePanels?: readonly QuestionnaireEditorPanel[];
  /** Runs synchronously in the browser alongside the built-in R4 checks. */
  validate?: (questionnaire: Questionnaire) => ValidationIssue[];
}

export interface ExtensionRegistry {
  plugins: readonly EditorPlugin[];
  itemControls: readonly ItemControlDefinition[];
  itemPanels: readonly ItemEditorPanel[];
  questionnairePanels: readonly QuestionnaireEditorPanel[];
  validators: readonly NonNullable<EditorPlugin['validate']>[];
}

/**
 * Build an ordered registry without global state. IDs are unique within each
 * category; item controls use the pair (system, code), never code alone.
 * Standard controls are opt-in via STANDARD_ITEM_CONTROLS.
 */
export function createExtensionRegistry(plugins: readonly EditorPlugin[] = []): ExtensionRegistry {
  const pluginIds = new Set<string>();
  const itemPanelIds = new Set<string>();
  const questionnairePanelIds = new Set<string>();
  const controls = new Set<string>();
  const itemControls: ItemControlDefinition[] = [];
  const itemPanels: ItemEditorPanel[] = [];
  const questionnairePanels: QuestionnaireEditorPanel[] = [];
  const validators: NonNullable<EditorPlugin['validate']>[] = [];
  for (const plugin of plugins) {
    registerId(pluginIds, plugin.id, 'plugin');
    for (const control of plugin.itemControls ?? []) {
      if (!control.system.trim() || !control.code.trim() || !control.label.trim()) {
        throw new Error(
          `Item control in plugin "${plugin.id}" requires a system, code, and label.`,
        );
      }
      registerId(controls, JSON.stringify([control.system, control.code]), 'item control');
      itemControls.push({
        ...control,
        ...(control.itemTypes ? { itemTypes: [...control.itemTypes] } : {}),
      });
    }
    for (const panel of plugin.itemPanels ?? []) {
      registerId(itemPanelIds, panel.id, 'item panel');
      itemPanels.push({ ...panel });
    }
    for (const panel of plugin.questionnairePanels ?? []) {
      registerId(questionnairePanelIds, panel.id, 'questionnaire panel');
      questionnairePanels.push({ ...panel });
    }
    if (plugin.validate) validators.push(plugin.validate);
  }
  return { plugins: [...plugins], itemControls, itemPanels, questionnairePanels, validators };
}

function registerId(ids: Set<string>, id: string, kind: string): void {
  if (!id.trim()) throw new Error(`An editor ${kind} requires a non-empty ID.`);
  if (ids.has(id)) throw new Error(`Duplicate editor ${kind}: ${id}`);
  ids.add(id);
}

type ExtensibleElement = { extension?: Extension[] };

/** Return the first occurrence; use element.extension directly for repeating extensions. */
export function getExtension(element: ExtensibleElement, url: string): Extension | undefined {
  return element.extension?.find((extension) => extension.url === url);
}

/**
 * Set one URL as a singleton, replacing all occurrences at the first occurrence's
 * position. Supply the complete replacement extension. Other URLs are untouched.
 * For repeatable extensions, edit the extension array explicitly instead.
 */
export function setExtension<T extends ExtensibleElement>(element: T, extension: Extension): T {
  const existing = element.extension ?? [];
  const first = existing.findIndex((entry) => entry.url === extension.url);
  const extensions = existing.filter((entry) => entry.url !== extension.url);
  extensions.splice(first === -1 ? extensions.length : first, 0, structuredClone(extension));
  return { ...element, extension: extensions };
}

/** Remove all occurrences of one URL, omitting the array when it becomes empty. */
export function removeExtension<T extends ExtensibleElement>(element: T, url: string): T {
  const result = { ...element };
  const extensions = element.extension?.filter((entry) => entry.url !== url);
  if (extensions?.length) result.extension = extensions;
  else delete result.extension;
  return result;
}

export function getItemControl(item: QuestionnaireItem): Coding | undefined {
  return getExtension(item, ITEM_CONTROL_URL)?.valueCodeableConcept?.coding?.[0];
}

/**
 * Replace the primary control coding, retaining extension/CodeableConcept metadata
 * and additional codings. Removing the selection removes the entire itemControl
 * extension. This deliberately touches no extension at another URL.
 */
export function setItemControl(
  item: QuestionnaireItem,
  coding?: Coding,
): Partial<QuestionnaireItem> {
  if (!coding) return { extension: removeExtension(item, ITEM_CONTROL_URL).extension };
  const previous = getExtension(item, ITEM_CONTROL_URL);
  const replacement: Extension = {
    ...previous,
    url: ITEM_CONTROL_URL,
    valueCodeableConcept: {
      ...previous?.valueCodeableConcept,
      coding: [
        structuredClone(coding),
        ...(previous?.valueCodeableConcept?.coding?.slice(1) ?? []),
      ],
    },
  };
  // Changing the value deliberately replaces malformed competing value[x] fields.
  // Child extensions cannot coexist with a value on a FHIR Extension (ext-1).
  for (const key of Object.keys(replacement)) {
    if (key === 'extension' || (key.startsWith('value') && key !== 'valueCodeableConcept')) {
      delete (replacement as unknown as Record<string, unknown>)[key];
    }
  }
  return { extension: setExtension(item, replacement).extension };
}

const groupControls = [
  ['list', 'List'],
  ['table', 'Vertical answer table'],
  ['htable', 'Horizontal answer table'],
  ['gtable', 'Group table'],
  ['header', 'Header'],
  ['footer', 'Footer'],
] as const;
const displayControls = [
  ['inline', 'Inline'],
  ['prompt', 'Prompt'],
  ['unit', 'Unit'],
  ['lower', 'Lower bound'],
  ['upper', 'Upper bound'],
  ['flyover', 'Flyover'],
  ['help', 'Help button'],
] as const;
const choiceControls = [
  ['atable', 'Answer table'],
  ['autocomplete', 'Autocomplete'],
  ['drop-down', 'Dropdown'],
  ['check-box', 'Checkboxes'],
  ['lookup', 'Lookup'],
  ['radio-button', 'Radio buttons'],
] as const;

/**
 * R4 control codes from https://hl7.org/fhir/R4/codesystem-questionnaire-item-control.html.
 * Item type filters are editor suggestions, not a terminology-validation rule.
 */
export const STANDARD_ITEM_CONTROLS: readonly ItemControlDefinition[] = [
  ...groupControls.map(([code, label]) => ({
    system: ITEM_CONTROL_SYSTEM,
    code,
    label,
    itemTypes: ['group'] as const,
  })),
  ...displayControls.map(([code, label]) => ({
    system: ITEM_CONTROL_SYSTEM,
    code,
    label,
    itemTypes: ['display'] as const,
  })),
  ...choiceControls.map(([code, label]) => ({
    system: ITEM_CONTROL_SYSTEM,
    code,
    label,
    itemTypes: ['choice', 'open-choice'] as const,
  })),
  {
    system: ITEM_CONTROL_SYSTEM,
    code: 'slider',
    label: 'Slider',
    itemTypes: ['integer', 'decimal', 'quantity'],
  },
  {
    system: ITEM_CONTROL_SYSTEM,
    code: 'spinner',
    label: 'Spinner',
    itemTypes: ['integer', 'decimal'],
  },
  {
    system: ITEM_CONTROL_SYSTEM,
    code: 'text-box',
    label: 'Text box',
    itemTypes: ['string', 'text', 'url'],
  },
];
