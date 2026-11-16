import { describe, expect, it } from 'vitest';
import type { Extension, Questionnaire, QuestionnaireItem } from 'fhir/r4';
import {
  createExtensionRegistry,
  getExtension,
  getItemControl,
  ITEM_CONTROL_SYSTEM,
  ITEM_CONTROL_URL,
  removeExtension,
  setExtension,
  setItemControl,
  STANDARD_ITEM_CONTROLS,
  type EditorPlugin,
} from './extensions';

const unrelated: Extension = {
  url: 'https://example.org/extensions/unrelated',
  valueString: 'preserve',
};
const item: QuestionnaireItem = { linkId: 'question', type: 'choice', extension: [unrelated] };
const coding = { system: ITEM_CONTROL_SYSTEM, code: 'radio-button' };
const Panel = () => null;

describe('extension registry', () => {
  it('starts empty and composes independent control, panel, and validation contributions in order', () => {
    expect(createExtensionRegistry()).toEqual({
      plugins: [],
      itemControls: [],
      itemPanels: [],
      questionnairePanels: [],
      validators: [],
    });
    const validate: NonNullable<EditorPlugin['validate']> = () => [
      { severity: 'warning', code: 'custom', path: 'Questionnaire', message: 'Custom rule' },
    ];
    const plugins: EditorPlugin[] = [
      { id: 'standard', itemControls: STANDARD_ITEM_CONTROLS },
      {
        id: 'example',
        itemControls: [{ system: 'https://example.org/controls', code: 'sample', label: 'Sample' }],
        itemPanels: [{ id: 'item-details', title: 'Details', component: Panel }],
        questionnairePanels: [{ id: 'questionnaire-details', title: 'Details', component: Panel }],
        validate,
      },
    ];
    const registry = createExtensionRegistry(plugins);
    expect(registry.itemControls).toHaveLength(STANDARD_ITEM_CONTROLS.length + 1);
    expect(registry.itemControls.at(-1)?.code).toBe('sample');
    expect(registry.itemPanels[0]?.component).toBe(Panel);
    expect(registry.questionnairePanels[0]?.component).toBe(Panel);
    const questionnaire: Questionnaire = { resourceType: 'Questionnaire', status: 'draft' };
    expect(registry.validators[0]?.(questionnaire)[0]?.code).toBe('custom');
  });

  it('rejects duplicate plugin IDs and duplicate controls from different plugins', () => {
    expect(() => createExtensionRegistry([{ id: 'same' }, { id: 'same' }])).toThrow(
      'Duplicate editor plugin',
    );
    const control = { system: 'https://example.org/controls', code: 'sample', label: 'Sample' };
    expect(() =>
      createExtensionRegistry([
        { id: 'first', itemControls: [control] },
        { id: 'second', itemControls: [control] },
      ]),
    ).toThrow('Duplicate editor item control');
  });

  it('identifies controls by system and code, without delimiter collisions', () => {
    const registry = createExtensionRegistry([
      {
        id: 'controls',
        itemControls: [
          { system: 'https://first.example/controls', code: 'sample', label: 'First' },
          { system: 'https://second.example/controls', code: 'sample', label: 'Second' },
          { system: 'a|b', code: 'c', label: 'Third' },
          { system: 'a', code: 'b|c', label: 'Fourth' },
        ],
      },
    ]);
    expect(registry.itemControls).toHaveLength(4);
  });

  it('rejects duplicate panels within each panel category and blank identifiers', () => {
    expect(() => createExtensionRegistry([{ id: ' ' }])).toThrow('non-empty ID');
    expect(() =>
      createExtensionRegistry([
        { id: 'empty', itemControls: [{ system: '', code: 'code', label: 'Label' }] },
      ]),
    ).toThrow('requires a system');
    const panel = { id: 'details', title: 'Details', component: Panel };
    expect(() =>
      createExtensionRegistry([
        { id: 'one', itemPanels: [panel] },
        { id: 'two', itemPanels: [panel] },
      ]),
    ).toThrow('Duplicate editor item panel');
    expect(() =>
      createExtensionRegistry([{ id: 'one', questionnairePanels: [panel, panel] }]),
    ).toThrow('Duplicate editor questionnaire panel');
    expect(
      createExtensionRegistry([{ id: 'one', itemPanels: [panel], questionnairePanels: [panel] }])
        .itemPanels,
    ).toHaveLength(1);
  });

  it('does not expose its control arrays as aliases of plugin input', () => {
    const controls = [
      {
        system: 'https://example.org/controls',
        code: 'sample',
        label: 'Sample',
        itemTypes: ['choice'] as QuestionnaireItem['type'][],
      },
    ];
    const registry = createExtensionRegistry([{ id: 'example', itemControls: controls }]);
    controls[0]!.label = 'Changed';
    controls[0]!.itemTypes.push('string');
    controls.push({
      system: 'https://example.org/controls',
      code: 'other',
      label: 'Other',
      itemTypes: [],
    });
    expect(registry.itemControls).toHaveLength(1);
    expect(registry.itemControls[0]?.label).toBe('Sample');
    expect(registry.itemControls[0]?.itemTypes).toEqual(['choice']);
  });
});

describe('FHIR extension helpers', () => {
  it('upserts a singleton without mutating the source or losing unrelated extensions', () => {
    const source = structuredClone(item);
    const added: Extension = {
      url: 'https://example.org/extensions/nested',
      extension: [{ url: 'label', valueString: 'Nested' }],
    };
    const result = setExtension(source, added);
    expect(source).toEqual(item);
    expect(result.extension).toEqual([unrelated, added]);
    added.extension![0]!.valueString = 'Changed later';
    expect(result.extension?.[1]?.extension?.[0]?.valueString).toBe('Nested');
    expect(getExtension(result, unrelated.url)).toEqual(unrelated);
  });

  it('replaces duplicate singleton URLs in place and leaves other URLs untouched', () => {
    const target = { url: 'https://example.org/extensions/singleton', valueString: 'old' };
    const source = {
      extension: [unrelated, target, { ...target }, { url: 'after', valueBoolean: true }],
    };
    const result = setExtension(source, { ...target, valueString: 'new' });
    expect(result.extension).toEqual([
      unrelated,
      { ...target, valueString: 'new' },
      { url: 'after', valueBoolean: true },
    ]);
    expect(source.extension).toHaveLength(4);
  });

  it('removes only the requested URL, omitting an emptied extension array', () => {
    const source = { linkId: 'question', extension: [unrelated] };
    expect(removeExtension(source, unrelated.url)).toEqual({ linkId: 'question' });
    expect(source.extension).toEqual([unrelated]);
    expect(removeExtension(source, 'https://example.org/not-present')).toEqual(source);
    expect(getExtension({}, unrelated.url)).toBeUndefined();
  });
});

describe('item controls', () => {
  it('round-trips an injected coding while preserving unrelated fields', () => {
    const source = structuredClone(item);
    const result = { ...source, ...setItemControl(source, coding) };
    expect(getItemControl(result)).toEqual(coding);
    expect(result.extension?.[0]).toEqual(unrelated);
    expect(source).toEqual(item);
    expect(result.linkId).toBe('question');
  });

  it('retains existing extension metadata, concept metadata, and additional codings', () => {
    const secondary = { system: 'https://example.org/controls', code: 'alternative' };
    const source: QuestionnaireItem = {
      ...item,
      extension: [
        unrelated,
        {
          id: 'control-id',
          url: ITEM_CONTROL_URL,
          valueCodeableConcept: {
            id: 'concept-id',
            text: 'Original concept text',
            coding: [{ system: ITEM_CONTROL_SYSTEM, code: 'drop-down' }, secondary],
          },
        },
      ],
    };
    const result = { ...source, ...setItemControl(source, coding) };
    expect(getExtension(result, ITEM_CONTROL_URL)).toEqual({
      id: 'control-id',
      url: ITEM_CONTROL_URL,
      valueCodeableConcept: {
        id: 'concept-id',
        text: 'Original concept text',
        coding: [coding, secondary],
      },
    });
    expect(getItemControl(source)?.code).toBe('drop-down');
  });

  it('repairs competing extension values when explicitly replacing a control', () => {
    const source: QuestionnaireItem = {
      ...item,
      extension: [
        {
          url: ITEM_CONTROL_URL,
          valueString: 'bad',
          extension: [{ url: 'bad', valueString: 'bad' }],
        },
      ],
    };
    const result = { ...source, ...setItemControl(source, coding) };
    expect(result.extension).toEqual([
      { url: ITEM_CONTROL_URL, valueCodeableConcept: { coding: [coding] } },
    ]);
  });

  it('clears the entire item-control extension without removing other extensions', () => {
    const selected = { ...item, ...setItemControl(item, coding) };
    expect(setItemControl(selected)).toEqual({ extension: [unrelated] });
    expect(
      setItemControl({
        ...item,
        extension: [{ url: ITEM_CONTROL_URL, valueCodeableConcept: { coding: [coding] } }],
      }),
    ).toEqual({ extension: undefined });
  });
});
