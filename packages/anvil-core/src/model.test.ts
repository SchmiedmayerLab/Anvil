import { describe, expect, it } from 'vitest';
import {
  createItem,
  createQuestionnaire,
  duplicateItem,
  flattenItems,
  getItem,
  insertItem,
  moveItem,
  parseQuestionnaire,
  removeItem,
  renameLinkId,
  serializeQuestionnaire,
  updateItem,
  type Questionnaire,
} from './model';

const fixture = (): Questionnaire => ({
  resourceType: 'Questionnaire',
  status: 'draft',
  item: [
    {
      linkId: 'group',
      type: 'group',
      item: [
        { linkId: 'first', type: 'boolean', text: 'First question' },
        {
          linkId: 'second',
          type: 'string',
          enableWhen: [{ question: 'first', operator: '=', answerBoolean: true }],
        },
      ],
    },
    {
      linkId: 'outside',
      type: 'string',
      enableWhen: [{ question: 'first', operator: 'exists', answerBoolean: true }],
    },
  ],
});

describe('FHIR JSON import/export', () => {
  it('round-trips unknown data, primitive metadata, nested extensions, and fields untouched by the editor', () => {
    const input = {
      ...fixture(),
      meta: { profile: ['https://example.test/Questionnaire'] },
      extension: [
        { url: 'https://example.test/custom', extension: [{ url: 'name', valueString: 'Custom' }] },
      ],
      modifierExtension: [{ url: 'https://example.test/modifier', valueBoolean: false }],
      _title: { extension: [{ url: 'https://example.test/translation', valueString: 'Titel' }] },
      futureField: { nested: ['preserve', 123, false] },
    };
    const parsed = parseQuestionnaire(JSON.stringify(input));
    const edited = updateItem(parsed, [0, 0], { text: 'Updated' });
    const output = JSON.parse(serializeQuestionnaire(edited));
    const expected = structuredClone(input);
    expected.item![0]!.item![0]!.text = 'Updated';
    expect(output).toEqual(expected);
  });

  it('keeps semantic mistakes available for repair', () => {
    expect(parseQuestionnaire('{"resourceType":"Questionnaire","item":[{}]}')).toEqual({
      resourceType: 'Questionnaire',
      item: [{}],
    });
  });

  it('preserves extension-only primitive metadata and aligned primitive array nulls during unrelated edits', () => {
    const absent = {
      extension: [
        { url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'unknown' },
      ],
    };
    const source = {
      resourceType: 'Questionnaire',
      status: 'draft',
      _title: absent,
      subjectType: ['Patient', null],
      _subjectType: [null, absent],
      item: [{ linkId: 'a', type: 'string', _text: absent, initial: [{ _valueString: absent }] }],
    };
    const result = updateItem(parseQuestionnaire(JSON.stringify(source)), [0], { required: true });
    expect(JSON.parse(serializeQuestionnaire(result))).toEqual({
      ...source,
      item: [{ ...source.item[0], required: true }],
    });
  });

  it.each([
    ['not JSON', 'Invalid JSON'],
    ['[]', 'resourceType'],
    ['{"resourceType":"Patient"}', 'resourceType'],
    ['{"resourceType":"Questionnaire","item":{}}', 'array of objects'],
    ['{"resourceType":"Questionnaire","item":[null]}', 'array of objects'],
    ['{"resourceType":"Questionnaire","title":{}}', 'must be a string'],
    ['{"resourceType":"Questionnaire","item":[{"required":"false"}]}', 'must be a boolean'],
    [
      '{"resourceType":"Questionnaire","item":[{"answerOption":[{"valueCoding":[]}]}]}',
      'must be an object',
    ],
    [
      '{"resourceType":"Questionnaire","item":[{"answerOption":[{"valueInteger":{}}]}]}',
      'must be a number',
    ],
    [
      '{"resourceType":"Questionnaire","item":[{"answerOption":[{"valueReference":{"display":{}}}]}]}',
      'must be a string',
    ],
    [
      '{"resourceType":"Questionnaire","item":[{"enableWhen":[{"answerQuantity":{"value":[]}}]}]}',
      'must be a number',
    ],
    [
      '{"resourceType":"Questionnaire","item":[{"initial":[{"valueBoolean":null}]}]}',
      'must be a boolean',
    ],
    ['{"resourceType":"Questionnaire","experimental":{}}', 'must be a boolean'],
    ['{"resourceType":"Questionnaire","extension":[{"valueString":{}}]}', 'must be a string'],
    [
      '{"resourceType":"Questionnaire","extension":[{"valueExpression":{"expression":{}}}]}',
      'must be a string',
    ],
    [
      '{"resourceType":"Questionnaire","extension":[{"valueCodeableConcept":{"coding":[null]}}]}',
      'array of objects',
    ],
    ['{"resourceType":"Questionnaire","__proto__":{"polluted":true}}', 'Unsupported property'],
  ])('rejects unsafe import %s', (json, error) =>
    expect(() => parseQuestionnaire(json)).toThrow(error),
  );

  it('limits nesting before the editor traverses the imported document', () => {
    let item: Record<string, unknown> = {};
    for (let index = 0; index < 100; index++) item = { item: [item] };
    expect(() =>
      parseQuestionnaire(JSON.stringify({ resourceType: 'Questionnaire', item: [item] })),
    ).toThrow('deeply nested');
  });
});

describe('immutable item editing', () => {
  it('edits nested items without changing unrelated branches or losing custom fields', () => {
    const original = fixture();
    const sibling = original.item![1];
    const result = updateItem(original, [0, 0], { text: 'Changed', required: true });
    expect(getItem(result, [0, 0])?.text).toBe('Changed');
    expect(getItem(original, [0, 0])?.text).toBe('First question');
    expect(result.item![1]).toBe(sibling);
    const cleared = updateItem(result, [0, 0], { required: undefined });
    expect(getItem(cleared, [0, 0])).not.toHaveProperty('required');
  });

  it('adds, reorders and removes nested items', () => {
    const original = fixture();
    const created = createItem(original, 'integer');
    const inserted = insertItem(original, created, [0], 1);
    expect(getItem(inserted, [0, 1])).toEqual(created);
    const moved = moveItem(inserted, [0, 1], -1);
    expect(getItem(moved, [0, 0])).toEqual(created);
    expect(removeItem(moved, [0, 0])).toEqual(original);
    expect(removeItem({ ...createQuestionnaire(), item: [created] }, [0])).not.toHaveProperty(
      'item',
    );
    expect(moveItem(original, [0], -1)).toEqual(original);
  });

  it('generates unique IDs across every level of the tree', () => {
    const questionnaire = insertItem(fixture(), { linkId: 'question-1', type: 'integer' }, [0]);
    expect(createItem(questionnaire, 'string').linkId).toBe('question-2');
    expect(flattenItems(questionnaire).map((entry) => entry.depth)).toEqual([0, 1, 1, 1, 0]);
  });

  it('duplicates a subtree with unique IDs and remaps its internal references only', () => {
    const original = fixture();
    const result = duplicateItem(original, [0]);
    const entries = flattenItems(result);
    expect(new Set(entries.map((entry) => entry.item.linkId)).size).toBe(entries.length);
    expect(getItem(result, [1, 1])?.enableWhen?.[0]?.question).toBe(
      getItem(result, [1, 0])?.linkId,
    );
    expect(getItem(result, [2])?.enableWhen?.[0]?.question).toBe('first');
    expect(getItem(original, [0, 1])?.enableWhen?.[0]?.question).toBe('first');
  });

  it('renames references throughout the document when an ID is unambiguous', () => {
    const renamed = renameLinkId(fixture(), [0, 0], 'new-first');
    expect(getItem(renamed, [0, 0])?.linkId).toBe('new-first');
    expect(getItem(renamed, [0, 1])?.enableWhen?.[0]?.question).toBe('new-first');
    expect(getItem(renamed, [1])?.enableWhen?.[0]?.question).toBe('new-first');
  });

  it('does not guess reference targets while repairing duplicate IDs', () => {
    const duplicate = insertItem(fixture(), { linkId: 'first', type: 'string' });
    const renamed = renameLinkId(duplicate, [0, 0], 'renamed');
    expect(getItem(renamed, [1])?.enableWhen?.[0]?.question).toBe('first');
  });

  it('treats stale item paths as no-ops', () => {
    const original = fixture();
    expect(getItem(original, [-1])).toBeUndefined();
    expect(updateItem(original, [42], { text: 'No' })).toBe(original);
    expect(insertItem(original, createItem(original, 'string'), [42])).toBe(original);
    expect(removeItem(original, [])).toBe(original);
    expect(duplicateItem(original, [42])).toBe(original);
  });
});
