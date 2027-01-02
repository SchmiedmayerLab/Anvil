//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  answerQuantityUnit,
  answerUnitIndex,
  extensionIndex,
  fromQuestionnaire,
  getItemControl,
  hasItemControl,
  hasUnits,
  ITEM_CONTROL_SYSTEM,
  sharedSystem,
  STANDARD_EXTENSIONS,
  UCUM_SYSTEM,
  UNIT_URL,
  unitChoices,
  unitCoding,
  unitLabel,
  unitOptionIndices,
  validateQuestionnaire,
  validateStandardExtensions,
  validateUnits,
  type Extension,
  type Questionnaire,
  type QuestionnaireItem,
  type ValidationIssue,
} from "../src";

const CUSTOM_SYSTEM = "https://example.org/fhir/CodeSystem/controls";

const questionnaire = (
  item: QuestionnaireItem[],
  extra: Partial<Questionnaire> = {},
): Questionnaire => ({
  resourceType: "Questionnaire",
  status: "draft",
  ...extra,
  item,
});

const control = (code?: string, system?: string): Extension => ({
  url: STANDARD_EXTENSIONS.itemControl,
  valueCodeableConcept: {
    coding: [{ ...(system ? { system } : {}), ...(code ? { code } : {}) }],
  },
});

const unitOption = (valueCoding?: Record<string, unknown>): Extension => ({
  url: STANDARD_EXTENSIONS.unitOption,
  ...(valueCoding ? { valueCoding } : {}),
});

const unitValueSet = (ref: string): Extension => ({
  url: STANDARD_EXTENSIONS.unitValueSet,
  valueCanonical: ref,
});

const validators = [
  { source: "standard", validate: validateStandardExtensions },
  { source: "standard", validate: validateUnits },
];

const validateIn = (q: Questionnaire): ValidationIssue[] =>
  validateQuestionnaire(q, { validators });

const validate = (...items: QuestionnaireItem[]): ValidationIssue[] =>
  validateIn(questionnaire(items));

const found = (issues: readonly ValidationIssue[], prefix: string): string[] =>
  issues
    .filter((i) => i.code.startsWith(prefix))
    .map((i) => `${i.code} ${i.path}`);

describe("standard extension validation", () => {
  it("locates a problem behind an entry that is not an extension", () => {
    const issues = validate({
      linkId: "reversed",
      type: "integer",
      extension: [
        null,
        { url: STANDARD_EXTENSIONS.minValue, valueInteger: 5 },
        { url: STANDARD_EXTENSIONS.maxValue, valueInteger: 1 },
      ] as unknown as Extension[],
    });
    expect(issues.map(({ path }) => path)).toContain(
      "Questionnaire.item[0].extension[1]",
    );
  });

  it("checks the type and order of minimum and maximum values", () => {
    const issues = validate(
      {
        linkId: "text",
        type: "string",
        extension: [{ url: STANDARD_EXTENSIONS.minValue, valueInteger: 1 }],
      },
      {
        linkId: "wrong-type",
        type: "integer",
        extension: [{ url: STANDARD_EXTENSIONS.maxValue, valueDecimal: 1.5 }],
      },
      {
        linkId: "reversed",
        type: "integer",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueInteger: 9 },
          { url: STANDARD_EXTENSIONS.maxValue, valueInteger: 3 },
        ],
      },
      {
        linkId: "quantities",
        type: "quantity",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueQuantity: { value: 5 } },
          { url: STANDARD_EXTENSIONS.maxValue, valueQuantity: { value: 1 } },
        ],
      },
      {
        linkId: "ordered",
        type: "date",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueDate: "2020-01-01" },
          { url: STANDARD_EXTENSIONS.maxValue, valueDate: "2021-01-01" },
        ],
      },
      {
        // A limit without a value has nothing to check.
        linkId: "empty",
        type: "integer",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue },
          { url: STANDARD_EXTENSIONS.maxValue, valueInteger: 3 },
        ],
      },
      {
        // Values of different kinds are not compared.
        linkId: "mixed",
        type: "quantity",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueQuantity: { value: 5 } },
          { url: STANDARD_EXTENSIONS.maxValue, valueQuantity: {} },
        ],
      },
    );
    expect(found(issues, "std.limit")).toEqual([
      "std.limit.type Questionnaire.item[0].extension[0]",
      "std.limit.type Questionnaire.item[1].extension[0]",
      "std.limit.order Questionnaire.item[2].extension[0]",
      "std.limit.order Questionnaire.item[3].extension[0]",
    ]);
    const byLinkId = (linkId: string) =>
      issues.find((i) => i.linkId === linkId && i.code === "std.limit.type");
    expect(byLinkId("text")?.message).toBe(
      "Minimum value does not apply to string items",
    );
    expect(byLinkId("text")?.severity).toBe("error");
    expect(byLinkId("wrong-type")?.message).toBe(
      "Maximum value must be valueInteger for an integer item, not valueDecimal",
    );
    expect(issues.find((i) => i.code === "std.limit.order")?.message).toBe(
      "Minimum value is greater than the maximum value",
    );
  });

  it.each([
    { min: "2026-05-01T10:00:00+02:00", max: "2026-05-01T09:00:00Z", count: 0 },
    { min: "2026-05-01T09:00:00Z", max: "2026-05-01T10:00:00+02:00", count: 1 },
  ])(
    "orders dateTime limits as instants: $min, $max",
    ({ min, max, count }) => {
      const issues = validate({
        linkId: "visit",
        type: "dateTime",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueDateTime: min },
          { url: STANDARD_EXTENSIONS.maxValue, valueDateTime: max },
        ],
      });
      expect(found(issues, "std.limit")).toHaveLength(count);
    },
  );

  it("names the item type of a mismatched limit with its article", () => {
    const issues = validate({
      linkId: "weight",
      type: "decimal",
      extension: [{ url: STANDARD_EXTENSIONS.maxValue, valueInteger: 2 }],
    });
    expect(issues.find((i) => i.code === "std.limit.type")?.message).toBe(
      "Maximum value must be valueDecimal for a decimal item, not valueInteger",
    );
  });

  it("checks item controls and slider steps", () => {
    const issues = validate(
      { linkId: "unknown", type: "string", extension: [control("fancy")] },
      { linkId: "misfit", type: "string", extension: [control("slider")] },
      {
        linkId: "custom",
        type: "string",
        extension: [control("fancy", CUSTOM_SYSTEM)],
      },
      {
        linkId: "slider",
        type: "integer",
        extension: [
          control("slider"),
          { url: STANDARD_EXTENSIONS.sliderStepValue, valueInteger: 0 },
        ],
      },
      {
        linkId: "spinner",
        type: "integer",
        extension: [
          control("spinner", ITEM_CONTROL_SYSTEM),
          { url: STANDARD_EXTENSIONS.sliderStepValue, valueInteger: 2 },
        ],
      },
      { linkId: "no-code", type: "string", extension: [control()] },
      { linkId: "group", type: "group", extension: [control("list")] },
    );
    expect(found(issues, "std.itemControl")).toEqual([
      "std.itemControl.unknown Questionnaire.item[0].extension[0]",
      "std.itemControl.type Questionnaire.item[1].extension[0]",
    ]);
    expect(
      issues.find((i) => i.code === "std.itemControl.unknown")?.message,
    ).toBe('"fancy" is not a FHIR item-control code');
    expect(issues.find((i) => i.code === "std.itemControl.type")?.message).toBe(
      'The "Slider" control is not meant for string items',
    );
    expect(found(issues, "std.slider")).toEqual([
      "std.slider.step Questionnaire.item[3].extension[1]",
    ]);
  });

  it("checks units listed twice, units without a code and the units of initial values", () => {
    const issues = validate(
      {
        linkId: "weight",
        type: "quantity",
        extension: [
          unitOption({ system: UCUM_SYSTEM, code: "kg", display: "kilograms" }),
          unitOption({ system: UCUM_SYSTEM, code: "kg" }),
          unitOption({ code: "[lb_av]" }),
          unitOption(),
        ],
        initial: [
          { valueQuantity: { value: 1, code: "kg", system: UCUM_SYSTEM } },
          {
            valueQuantity: {
              value: 1,
              code: "kg",
              system: "https://other.example",
            },
          },
          { valueQuantity: { value: 1, code: "[lb_av]" } },
          { valueQuantity: { value: 1, unit: "kilograms" } },
          { valueQuantity: { value: 1, unit: "[lb_av]" } },
          { valueQuantity: { value: 1, unit: "stone" } },
          { valueQuantity: { value: 1 } },
          { valueString: "no quantity" },
          "not an initial" as never,
        ],
      },
      {
        linkId: "plain",
        type: "quantity",
        extension: [unitOption({ system: UCUM_SYSTEM, code: "kg" })],
        initial: [{ valueQuantity: { value: 1, code: "kg" } }],
      },
      {
        // Without any usable unit there is nothing to check initial values against.
        linkId: "codeless",
        type: "quantity",
        extension: [unitOption({ display: "no code" })],
        initial: [{ valueQuantity: { value: 1, unit: "stone" } }],
      },
    );
    expect(found(issues, "std.unit")).toEqual([
      "std.unitOption.duplicate Questionnaire.item[0].extension[1]",
      "std.unitOption.code Questionnaire.item[0].extension[3]",
      "std.unit.initial Questionnaire.item[0].initial[1]",
      "std.unit.initial Questionnaire.item[0].initial[5]",
      "std.unitOption.code Questionnaire.item[2].extension[0]",
    ]);
    expect(
      issues.find((i) => i.code === "std.unitOption.duplicate")?.message,
    ).toBe('Unit "kg" is listed twice');
  });

  it("checks that units belong to quantity questions and are given one way", () => {
    const issues = validateIn(
      questionnaire(
        [
          {
            linkId: "count",
            type: "integer",
            extension: [unitValueSet("#units")],
          },
          {
            linkId: "both",
            type: "quantity",
            extension: [unitOption({ code: "kg" }), unitValueSet("#units")],
            initial: [{ valueQuantity: { value: 1, code: "g" } }],
          },
          {
            linkId: "from-set",
            type: "quantity",
            extension: [unitValueSet("#units")],
            initial: [
              { valueQuantity: { value: 1, code: "g" } },
              { valueQuantity: { value: 1, code: "kg" } },
            ],
          },
        ],
        {
          contained: [
            {
              resourceType: "ValueSet",
              id: "units",
              status: "active",
              compose: {
                include: [
                  {
                    system: UCUM_SYSTEM,
                    concept: [{ code: "g", display: "grams" }],
                  },
                ],
              },
            },
          ],
        },
      ),
    );
    expect(found(issues, "std.unit")).toEqual([
      "std.unit.type Questionnaire.item[0].extension[0]",
      "std.unit.both Questionnaire.item[1].extension[1]",
      "std.unit.initial Questionnaire.item[2].initial[1]",
    ]);
    expect(issues.find((i) => i.code === "std.unit.type")?.message).toBe(
      "Units only apply to quantity questions, not integer",
    );
  });
});

it("does not warn about a condition on a question without coded units", () => {
  const issues = validate(
    {
      linkId: "weight",
      type: "quantity",
      extension: [unitOption({ code: "kg", display: "Kilogram" })],
    },
    {
      linkId: "target",
      type: "display",
      enableWhen: [
        {
          question: "weight",
          operator: "=",
          answerQuantity: { value: 80, unit: "Kilogram" },
        },
      ],
    },
  );
  expect(found(issues, "std.unit.condition")).toEqual([]);
});

it("warns when a condition compares coded units with a quantity the question cannot code", () => {
  const unit = { system: UCUM_SYSTEM, code: "kg" };
  const condition = (
    answerQuantity: Record<string, unknown>,
    question = "weight",
  ) => ({ question, operator: "=" as const, answerQuantity });
  const issues = validate(
    { linkId: "weight", type: "quantity", extension: [unitOption(unit)] },
    {
      linkId: "mass",
      type: "quantity",
      extension: [
        unitOption(unit),
        unitOption({ system: "urn:local", code: "stone" }),
      ],
    },
    { linkId: "free", type: "quantity" },
    {
      linkId: "plain",
      type: "display",
      // The core rules report a code without a system.
      enableWhen: [condition({ value: 80, code: "kg" }, "free")],
    },
    {
      linkId: "target",
      type: "display",
      enableBehavior: "any",
      enableWhen: [
        condition({ value: 80, unit: "kg" }),
        condition({ value: 80, ...unit }),
        condition({ value: 80 }, "free"),
        condition({ value: 80, code: "kg" }),
        condition({ value: 80, system: UCUM_SYSTEM }),
        condition({ value: 12, code: "stone" }, "mass"),
        condition({ value: 12, code: "lb" }, "mass"),
      ],
    },
  );
  expect(found(issues, "std.unit.condition")).toEqual([
    "std.unit.condition Questionnaire.item[4].enableWhen[0].answerQuantity",
    "std.unit.condition Questionnaire.item[4].enableWhen[4].answerQuantity",
  ]);
});

it("reads an empty unit code as no code", () => {
  const empty = unitOption({ system: UCUM_SYSTEM, code: "" });
  const item: QuestionnaireItem = {
    linkId: "q",
    type: "quantity",
    extension: [empty, unitOption({ system: UCUM_SYSTEM, code: "kg" })],
  };
  // The empty option offers no unit, so kg is the question's only unit.
  const kg = { system: UCUM_SYSTEM, code: "kg", unit: "kg" };
  expect(answerQuantityUnit(item, undefined)).toEqual(kg);
  expect(answerQuantityUnit(item, "")).toEqual(kg);
  expect(
    answerQuantityUnit(
      { linkId: "e", type: "quantity", extension: [empty] },
      "",
    ),
  ).toEqual({});
});

it("records a chosen unit with the system of the first option with its code", () => {
  const item: QuestionnaireItem = {
    linkId: "q",
    type: "quantity",
    extension: [
      unitOption({ system: UCUM_SYSTEM, code: "kg" }),
      unitOption({ system: "urn:local", code: "kg" }),
    ],
  };
  const choices = [
    { system: UCUM_SYSTEM, code: "kg" },
    { system: "urn:local", code: "kg" },
  ];
  expect(answerUnitIndex(choices, item, choices[0])).toBe(0);
  expect(answerUnitIndex(choices, item, choices[1])).toBe(-1);
  expect(answerUnitIndex(choices, item, { code: "g" })).toBe(-1);
});

describe("standard extension helpers", () => {
  it("reads item controls from the FHIR or another code system", () => {
    const standard: QuestionnaireItem = {
      linkId: "standard",
      type: "integer",
      extension: [control("slider", ITEM_CONTROL_SYSTEM)],
    };
    const bare: QuestionnaireItem = {
      linkId: "bare",
      type: "integer",
      extension: [control("slider")],
    };
    const custom: QuestionnaireItem = {
      linkId: "custom",
      type: "integer",
      extension: [control("stars", CUSTOM_SYSTEM)],
    };
    expect(getItemControl(custom)).toEqual({
      system: CUSTOM_SYSTEM,
      code: "stars",
    });
    expect(getItemControl({ linkId: "none", type: "integer" })).toBeUndefined();
    expect(hasItemControl(standard, "slider")).toBe(true);
    expect(hasItemControl(bare, "slider")).toBe(true);
    expect(hasItemControl(standard, "spinner")).toBe(false);
    expect(hasItemControl(custom, "stars")).toBe(false);
    expect(hasItemControl(custom, "stars", CUSTOM_SYSTEM)).toBe(true);
  });

  it("finds unit options and unit value sets, skipping malformed entries", () => {
    const item = {
      linkId: "weight",
      type: "quantity",
      extension: [
        "not an extension",
        unitOption({ system: UCUM_SYSTEM, code: "kg" }),
        unitValueSet("#units"),
        unitOption({ code: "g", display: "grams" }),
        { url: STANDARD_EXTENSIONS.unitOption, valueCoding: "kg" },
      ],
    } as unknown as QuestionnaireItem;
    expect(unitOptionIndices(item)).toEqual([1, 3, 4]);
    expect(extensionIndex(item, STANDARD_EXTENSIONS.unitValueSet)).toBe(2);
    expect(extensionIndex(item, "http://example.org/missing")).toBe(-1);
    expect(
      unitCoding({
        url: STANDARD_EXTENSIONS.unitOption,
        valueCoding: "kg",
      } as unknown as Extension),
    ).toBeUndefined();
    expect(hasUnits(item)).toBe(true);
    expect(
      hasUnits({
        linkId: "set",
        type: "quantity",
        extension: [unitValueSet("#units")],
      }),
    ).toBe(true);
    expect(hasUnits({ linkId: "none", type: "quantity" })).toBe(false);
    expect(
      unitOptionIndices({
        linkId: "odd",
        type: "quantity",
        extension: "not a list",
      } as unknown as QuestionnaireItem),
    ).toEqual([]);
  });

  it("lists unit choices from the options, else from a contained value set", () => {
    const valueSet = {
      resourceType: "ValueSet" as const,
      id: "units",
      status: "active" as const,
      compose: {
        include: [
          {
            system: UCUM_SYSTEM,
            concept: [{ code: "g", display: "grams" }, { code: "kg" }],
          },
        ],
      },
    };
    const options: QuestionnaireItem = {
      linkId: "options",
      type: "quantity",
      extension: [
        unitOption({ system: UCUM_SYSTEM, code: "kg" }),
        unitOption({ display: "no code" }),
      ],
    };
    const fromSet: QuestionnaireItem = {
      linkId: "set",
      type: "quantity",
      extension: [unitValueSet("#units")],
    };
    const missing: QuestionnaireItem = {
      linkId: "missing",
      type: "quantity",
      extension: [unitValueSet("#elsewhere")],
    };
    const document = fromQuestionnaire(
      questionnaire([options, fromSet, missing], { contained: [valueSet] }),
    );
    expect(unitChoices(options, document)).toEqual([
      { system: UCUM_SYSTEM, code: "kg" },
    ]);
    expect(unitChoices(fromSet)).toEqual([]);
    const choices = unitChoices(fromSet, document);
    expect(choices.map(unitLabel)).toEqual(["grams", "kg"]);
    expect(unitChoices(missing, document)).toEqual([]);
    expect(unitLabel({})).toBe("");
  });

  it("uses the authored fixed unit and leaves an incomplete fixed unit unresolved", () => {
    const fixed = { system: UCUM_SYSTEM, code: "kg", display: "kilograms" };
    const choices = (extension: Extension) =>
      unitChoices({
        linkId: "weight",
        type: "quantity",
        extension: [extension],
      });
    expect(choices({ url: UNIT_URL, valueCoding: fixed })).toEqual([fixed]);
    expect(
      choices({ url: UNIT_URL, valueCoding: { display: "kilograms" } }),
    ).toEqual([]);
  });

  it("offers the included unit concepts of a value set as Grove does", () => {
    const item: QuestionnaireItem = {
      linkId: "q",
      type: "quantity",
      extension: [unitValueSet("#units")],
    };
    const include = [
      { system: UCUM_SYSTEM, concept: [{ code: "kg" }, { code: "g" }] },
      { system: "urn:other", concept: [{ code: "kg" }] },
    ];
    const exclude = [{ system: UCUM_SYSTEM, concept: [{ code: "kg" }] }];
    const choices = (body: Record<string, unknown>) =>
      unitChoices(
        item,
        fromQuestionnaire(
          questionnaire([item], {
            contained: [{ resourceType: "ValueSet", id: "units", ...body }],
          }),
        ),
      );
    // As in Grove, excludes do not count.
    expect(choices({ compose: { include, exclude } })).toEqual([
      { system: UCUM_SYSTEM, code: "kg" },
      { system: UCUM_SYSTEM, code: "g" },
      { system: "urn:other", code: "kg" },
    ]);
    const expansion = {
      total: 1,
      contains: [{ system: UCUM_SYSTEM, code: "kg" }],
    };
    // As in Grove, an expansion offers no units.
    expect(choices({ expansion })).toEqual([]);
    expect(choices({})).toEqual([]);
    expect(choices({ compose: "invalid compose", expansion })).toEqual([]);
    expect(choices({ compose: { include: [null] }, expansion })).toEqual([]);
    expect(
      choices({ expansion: { ...expansion, offset: 1, total: 2 } }),
    ).toEqual([]);
    expect(
      choices({
        expansion: {
          contains: [{ system: UCUM_SYSTEM, code: "kg", abstract: true }],
        },
      }),
    ).toEqual([]);
    expect(
      choices({ compose: { include: [...include, { system: UCUM_SYSTEM }] } }),
    ).toHaveLength(3);
    expect(
      choices({
        compose: {
          include,
          exclude: [
            {
              ...exclude[0],
              filter: [{ property: "code", op: "=", value: "kg" }],
            },
          ],
        },
        expansion,
      }),
    ).toHaveLength(3);
    expect(
      choices({
        compose: {
          include: [
            { ...include[0], version: "2.1" },
            { valueSet: ["urn:unresolved"] },
          ],
        },
        expansion,
      }),
    ).toEqual([
      { system: UCUM_SYSTEM, code: "kg" },
      { system: UCUM_SYSTEM, code: "g" },
    ]);
    expect(
      unitChoices({
        ...item,
        extension: [...(item.extension ?? []), unitOption({ code: "kg" })],
      }),
    ).toEqual([]);
  });

  it("leaves an omitted fixed-unit system absent and rejects an explicitly empty system", () => {
    const fixed = { code: "kg", display: "kilograms" };
    const choices = (valueCoding: typeof fixed & { system?: string }) =>
      unitChoices({
        linkId: "weight",
        type: "quantity",
        extension: [{ url: UNIT_URL, valueCoding }],
      });
    expect(choices(fixed)).toEqual([fixed]);
    expect(choices({ ...fixed, system: "" })).toEqual([]);
  });

  it("names the system all units share", () => {
    expect(sharedSystem([])).toBe(UCUM_SYSTEM);
    expect(
      sharedSystem([
        { system: UCUM_SYSTEM, code: "kg" },
        { system: UCUM_SYSTEM, code: "g" },
      ]),
    ).toBe(UCUM_SYSTEM);
    expect(sharedSystem([{ code: "kg" }])).toBeUndefined();
    expect(
      sharedSystem([{ system: UCUM_SYSTEM, code: "kg" }, { code: "g" }]),
    ).toBeNull();
  });
});

it("finds the first option whose unit code is the same text", () => {
  const item: QuestionnaireItem = {
    linkId: "q",
    type: "quantity",
    extension: [
      unitOption({ system: "urn:a", code: "\u00e9" }),
      unitOption({ system: "urn:b", code: "e\u0301" }),
    ],
  };
  expect(answerQuantityUnit(item, "e\u0301").system).toBe("urn:a");
});
