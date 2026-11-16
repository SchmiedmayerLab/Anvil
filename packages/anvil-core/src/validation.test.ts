import { describe, expect, it } from 'vitest';
import { validateQuestionnaire } from './validation';

const questionnaire = (item: unknown[], extra: Record<string, unknown> = {}) => ({
  resourceType: 'Questionnaire',
  status: 'draft',
  item,
  ...extra,
});
const codes = (value: unknown) => validateQuestionnaire(value).map((issue) => issue.code);

describe('local R4 authoring validation', () => {
  it('accepts a valid nested questionnaire with typed answers and conditions', () => {
    expect(
      validateQuestionnaire(
        questionnaire(
          [
            { linkId: 'consent', type: 'boolean', initial: [{ valueBoolean: false }] },
            {
              linkId: 'group',
              type: 'group',
              item: [
                {
                  linkId: 'choice',
                  type: 'choice',
                  answerOption: [
                    {
                      valueCoding: { system: 'https://example.test', code: 'a', display: 'Alpha' },
                      initialSelected: true,
                    },
                  ],
                },
                {
                  linkId: 'name',
                  type: 'string',
                  maxLength: 80,
                  enableWhen: [{ question: 'consent', operator: '=', answerBoolean: true }],
                },
              ],
            },
          ],
          {
            name: 'ValidQuestionnaire',
            url: 'urn:uuid:example',
            date: '2024-02-29T12:00:00+01:00',
          },
        ),
      ),
    ).toEqual([]);
  });

  it('accepts valid extensions and retains custom modifier semantics as a warning', () => {
    const value = {
      resourceType: 'Questionnaire',
      status: 'draft',
      extension: [
        { url: 'https://example.test/complex', extension: [{ url: 'child', valueBoolean: false }] },
      ],
      modifierExtension: [{ url: 'https://example.test/modifier', valueString: 'meaning' }],
    };
    expect(validateQuestionnaire(value)).toEqual([
      expect.objectContaining({ code: 'modifier-extension', severity: 'warning' }),
    ]);
  });

  it('rejects malformed root and required primitive fields without throwing', () => {
    expect(codes(null)).toContain('structure');
    expect(codes({ resourceType: 'Patient' })).toEqual(
      expect.arrayContaining(['resource-type', 'status']),
    );
    expect(codes(questionnaire([{ linkId: '', type: 'unsupported' }]))).toEqual(
      expect.arrayContaining(['primitive', 'item-type']),
    );
    expect(
      codes(questionnaire([null, false, { linkId: 'a', type: 'integer', item: 'bad' }])),
    ).toContain('structure');
  });

  it('finds duplicate linkIds across nested groups with navigable item paths', () => {
    const result = validateQuestionnaire(
      questionnaire([
        { linkId: 'a', type: 'string' },
        { linkId: 'g', type: 'group', item: [{ linkId: 'a', type: 'string' }] },
      ]),
    );
    expect(result.filter((issue) => issue.code === 'que-2').map((issue) => issue.itemPath)).toEqual(
      [[0], [1, 0]],
    );
  });

  it('enforces group and display invariants, including false-valued forbidden flags', () => {
    expect(
      codes(
        questionnaire([
          { linkId: 'g', type: 'group' },
          {
            linkId: 'd',
            type: 'display',
            item: [{ linkId: 'child', type: 'string' }],
            code: [{ code: 'x' }],
            required: false,
            repeats: false,
            readOnly: false,
            initial: [{ valueString: 'x' }],
          },
        ]),
      ),
    ).toEqual(expect.arrayContaining(['que-1', 'que-3', 'que-6', 'que-8', 'que-9']));
  });

  it('enforces answer options, initial values and maxLength invariants', () => {
    expect(
      codes(
        questionnaire([
          {
            linkId: 'a',
            type: 'string',
            answerOption: [{ valueString: 'x' }],
            answerValueSet: 'https://example.test/values',
            initial: [{ valueString: 'a' }, { valueString: 'b' }],
          },
          { linkId: 'b', type: 'boolean', answerOption: [{ valueString: 'x' }] },
          { linkId: 'c', type: 'date', maxLength: 2 },
        ]),
      ),
    ).toEqual(expect.arrayContaining(['que-4', 'que-5', 'que-10', 'que-11', 'que-13']));
  });

  it('validates every answer choice and its actual type', () => {
    expect(
      codes(
        questionnaire([
          { linkId: 'a', type: 'string', initial: [{ valueString: 'x', valueBoolean: false }] },
          { linkId: 'b', type: 'integer', initial: [{ valueString: 'x' }] },
          { linkId: 'c', type: 'choice', answerOption: [{ valueBoolean: true }] },
          { linkId: 'd', type: 'integer', initial: [{ valueInteger: 1.2 }] },
          { linkId: 'e', type: 'integer', maxLength: -1 },
        ]),
      ),
    ).toEqual(expect.arrayContaining(['choice', 'answer-type', 'primitive']));
  });

  it('requires enableBehavior for two conditions and checks exists answerBoolean', () => {
    const value = questionnaire([
      { linkId: 'a', type: 'boolean' },
      {
        linkId: 'b',
        type: 'string',
        enableWhen: [
          { question: 'a', operator: 'exists', answerString: 'true' },
          { question: 'a', operator: '=', answerBoolean: false },
        ],
      },
    ]);
    expect(codes(value)).toEqual(expect.arrayContaining(['que-7', 'que-12']));
  });

  it('checks local references, answer-type mismatches and cyclic dependencies', () => {
    const value = questionnaire([
      {
        linkId: 'a',
        type: 'boolean',
        enableWhen: [{ question: 'b', operator: '=', answerBoolean: true }],
      },
      {
        linkId: 'b',
        type: 'string',
        enableWhen: [{ question: 'a', operator: '=', answerBoolean: true }],
      },
      {
        linkId: 'c',
        type: 'string',
        enableWhen: [{ question: 'missing', operator: 'exists', answerBoolean: false }],
      },
    ]);
    expect(codes(value)).toEqual(
      expect.arrayContaining(['enable-answer-type', 'enable-cycle', 'enable-reference']),
    );
  });

  it.each([
    ['2023-02-29', true],
    ['2024-02-29', false],
    ['2024-13-01', true],
    ['2024', false],
    ['2024-11', false],
    ['2024-11-00', true],
    ['2024-11-01T10:20:30', true],
    ['2024-11-01T10:20:30Z', false],
    ['2024-11-01T10:20:30+14:30', true],
  ])('validates dateTime %s', (date, invalid) => {
    expect(
      codes({ resourceType: 'Questionnaire', status: 'draft', date }).includes('primitive'),
    ).toBe(invalid);
  });

  it('validates extension value exclusivity and typed payloads at any depth', () => {
    expect(
      codes(
        questionnaire([
          {
            linkId: 'a',
            type: 'string',
            extension: [
              { url: 'https://example.test/a', valueBoolean: 'true' },
              {
                url: 'https://example.test/b',
                valueString: 'x',
                extension: [{ url: 'child', valueString: 'y' }],
              },
              { url: 'https://example.test/c' },
            ],
          },
        ]),
      ),
    ).toEqual(expect.arrayContaining(['primitive', 'ext-1']));
  });

  it('rejects circular runtime objects without crashing but accepts shared acyclic data', () => {
    const value: Record<string, unknown> = { resourceType: 'Questionnaire', status: 'draft' };
    value.self = value;
    expect(codes(value)).toContain('structure');
    const coding = { system: 'urn:test', code: 'a' };
    expect(
      validateQuestionnaire(
        questionnaire([
          {
            linkId: 'a',
            type: 'choice',
            answerOption: [{ valueCoding: coding }, { valueCoding: coding }],
          },
        ]),
      ),
    ).toEqual([]);
  });

  it('validates long dependency chains without exhausting the call stack', () => {
    const items = Array.from({ length: 10_000 }, (_, index) => ({
      linkId: `item-${index}`,
      type: 'boolean',
      ...(index < 9_999
        ? {
            enableWhen: [
              { question: `item-${index + 1}`, operator: 'exists', answerBoolean: true },
            ],
          }
        : {}),
    }));
    expect(validateQuestionnaire(questionnaire(items))).toEqual([]);
  });

  it('accepts aligned primitive array nulls when metadata supplies the element', () => {
    const absent = {
      extension: [
        { url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'unknown' },
      ],
    };
    const value = {
      resourceType: 'Questionnaire',
      status: 'draft',
      subjectType: ['Patient', null],
      _subjectType: [null, absent],
      _derivedFrom: [absent],
    };
    expect(validateQuestionnaire(value)).toEqual([]);
    expect(codes({ ...value, _subjectType: [null, null] })).toContain('primitive');
  });

  it('handles required elements and answer values represented only by primitive metadata', () => {
    const absent = {
      extension: [
        { url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'unknown' },
      ],
    };
    const result = validateQuestionnaire({
      resourceType: 'Questionnaire',
      _status: absent,
      item: [{ _linkId: absent, type: 'string', initial: [{ _valueString: absent }] }],
    });
    expect(result.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(result.filter((issue) => issue.code === 'primitive-value-unavailable')).toHaveLength(2);
  });

  it('counts metadata-only elements for presence-based item invariants', () => {
    const absent = {
      extension: [
        { url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'unknown' },
      ],
    };
    expect(
      codes(
        questionnaire([
          {
            linkId: 'd',
            type: 'display',
            _required: absent,
            _readOnly: absent,
            _maxLength: absent,
          },
          {
            linkId: 'a',
            type: 'choice',
            answerOption: [{ valueString: 'x' }],
            _answerValueSet: absent,
          },
        ]),
      ),
    ).toEqual(expect.arrayContaining(['que-6', 'que-9', 'que-10', 'que-4']));
  });

  it('rejects empty complex values and malformed primitive metadata', () => {
    expect(
      codes(questionnaire([{ linkId: 'a', type: 'choice', answerOption: [{ valueCoding: {} }] }])),
    ).toContain('ele-1');
    expect(
      codes(questionnaire([{ linkId: 'a', type: 'string', initial: [{ _valueString: {} }] }])),
    ).toContain('primitive-metadata');
    expect(
      codes(
        questionnaire([
          { linkId: 'a', type: 'choice', answerOption: [{ _valueCoding: { id: 'wrong-type' } }] },
        ]),
      ),
    ).toContain('primitive-metadata');
    expect(
      codes({
        resourceType: 'Questionnaire',
        status: 'draft',
        extension: [{ url: 'urn:example', _valueString: null }],
      }),
    ).toContain('primitive-metadata');
  });

  it('handles invalid types matching object prototype property names without throwing', () => {
    for (const type of ['__proto__', 'constructor', 'toString']) {
      expect(
        codes(questionnaire([{ linkId: 'a', type, initial: [{ valueString: 'x' }] }])),
      ).toContain('item-type');
      expect(
        codes(
          questionnaire([
            { linkId: 'a', type, answerOption: [{ valueString: 'x' }] },
            {
              linkId: 'b',
              type: 'string',
              enableWhen: [{ question: 'a', operator: '=', answerString: 'x' }],
            },
          ]),
        ),
      ).toContain('item-type');
    }
    const badPrimitive = { toString: null };
    expect(
      codes(
        questionnaire([
          {
            linkId: 'a',
            type: 'string',
            enableBehavior: badPrimitive,
            enableWhen: [
              {
                question: 'a',
                operator: badPrimitive,
                answerQuantity: { comparator: badPrimitive },
              },
            ],
          },
        ]),
      ),
    ).toEqual(expect.arrayContaining(['binding', 'operator']));
  });

  it('validates coding primitives and malformed HTTP canonical URLs', () => {
    expect(
      codes(
        questionnaire(
          [
            {
              linkId: 'a',
              type: 'choice',
              answerOption: [{ valueCoding: { code: ' leading', system: 'https://bad uri' } }],
            },
          ],
          { url: 'https://' },
        ),
      ),
    ).toEqual(expect.arrayContaining(['primitive']));
    expect(
      validateQuestionnaire({
        resourceType: 'Questionnaire',
        status: 'draft',
        url: 'https://example.test/Questionnaire/a',
      }),
    ).toEqual([]);
  });
});
