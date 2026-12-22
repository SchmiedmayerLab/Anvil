//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  computeEnabled,
  evaluateCondition,
  fromQuestionnaire,
  initialAnswerMap,
  initialAnswers,
  previewEnablement,
  validateQuestionnaire,
  type PreviewAnswer,
  type Questionnaire,
  type QuestionnaireEnableWhen,
  type QuestionnaireItem,
} from "../src";
import sample from "./fixtures/sample.json";
import { at } from "./helpers";

const doc = fromQuestionnaire(sample as unknown as Questionnaire);
const uids = (linkIds: string[]) => {
  const out: string[] = [];
  const visit = (items: typeof doc.items) =>
    items.forEach((i) => {
      if (linkIds.includes(i.data.linkId)) out.push(i.uid);
      visit(i.children);
    });
  visit(doc.items);
  return out;
};

describe("enableWhen evaluation", () => {
  it("compares answers by type", () => {
    const answers = new Map([["n", [{ type: "Integer", value: 5 }]]]);
    expect(
      evaluateCondition(
        { question: "n", operator: ">", answerInteger: 3 },
        answers,
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        { question: "n", operator: "<=", answerInteger: 4 },
        answers,
      ),
    ).toBe(false);
    expect(
      evaluateCondition(
        { question: "n", operator: "=", answerDecimal: 5 },
        answers,
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        { question: "n", operator: "exists", answerBoolean: true },
        answers,
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        { question: "x", operator: "exists", answerBoolean: false },
        answers,
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        { question: "x", operator: "!=", answerInteger: 1 },
        answers,
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        { question: "n", operator: "!=", answerInteger: 1 },
        answers,
      ),
    ).toBe(true);
  });

  it('treats "!=" as FHIR does: true unless an answer equals the value', () => {
    const notA = {
      question: "q",
      operator: "!=",
      answerString: "a",
    } as const;
    const holds = (...values: string[]) =>
      evaluateCondition(
        notA,
        new Map([["q", values.map((value) => ({ type: "String", value }))]]),
      );
    expect(evaluateCondition(notA, new Map())).toBe(true);
    expect(holds()).toBe(true);
    expect(holds("a")).toBe(false);
    expect(holds("b")).toBe(true);
    expect(holds("b", "a")).toBe(false);
    expect(holds("b", "c")).toBe(true);
    // Every other operator stays false without an answer.
    for (const operator of ["=", ">", "<", ">=", "<="] as const)
      expect(evaluateCondition({ ...notA, operator }, new Map())).toBe(false);

    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "gate", type: "boolean" },
        {
          linkId: "q",
          type: "string",
          enableWhen: [
            { question: "gate", operator: "=", answerBoolean: true },
          ],
        },
        { linkId: "other", type: "display", enableWhen: [notA] },
      ],
    }).items;
    const state = (answers: Map<string, PreviewAnswer[]>) =>
      previewEnablement(items, answers).get(at(items, 2).uid);
    // A disabled question contributes no answers.
    const disabled = new Map([
      ["gate", [{ type: "Boolean", value: false }]],
      ["q", [{ type: "String", value: "a" }]],
    ]);
    expect(state(disabled)).toBe("enabled");
    expect(
      state(
        new Map([...disabled, ["gate", [{ type: "Boolean", value: true }]]]),
      ),
    ).toBe("disabled");
    expect(state(new Map())).toBe("enabled");
  });

  it("orders comparable numbers, quantities and dates", () => {
    const holds = (
      answer: PreviewAnswer,
      operator: QuestionnaireEnableWhen["operator"],
      expected: Partial<QuestionnaireEnableWhen>,
    ) =>
      evaluateCondition(
        { question: "q", operator, ...expected },
        new Map([["q", [answer]]]),
      );
    const decimal = { type: "Decimal", value: 2.5 };
    expect(holds(decimal, ">=", { answerDecimal: 2.5 })).toBe(true);
    expect(holds(decimal, "<", { answerDecimal: 3 })).toBe(true);
    expect(holds(decimal, "<", { answerDecimal: 2 })).toBe(false);
    expect(holds(decimal, ">=", { answerDecimal: 3 })).toBe(false);

    const unit = { system: "http://unitsofmeasure.org", code: "kg" };
    const quantity = { type: "Quantity", value: { value: 70, ...unit } };
    expect(
      holds(quantity, ">", { answerQuantity: { value: 60, ...unit } }),
    ).toBe(true);
    expect(holds(quantity, "<=", { answerQuantity: { value: 60 } })).toBe(
      false,
    );
    expect(holds(quantity, ">", { answerQuantity: {} })).toBe(false);
    expect(
      holds(quantity, "=", { answerQuantity: { value: 70, unit: "kg" } }),
    ).toBe(false);
    expect(
      holds({ type: "Quantity", value: "70 kg" }, ">", {
        answerQuantity: { value: 60 },
      }),
    ).toBe(false);

    const date = { type: "Date", value: "2024-05-01" };
    expect(holds(date, ">", { answerDate: "2024-01-01" })).toBe(true);
    expect(holds(date, "<", { answerDate: "2024-01-01" })).toBe(false);
    expect(holds(date, "<=", { answerDate: "2024-05-01" })).toBe(true);
    expect(holds(date, ">=", { answerDate: "2025-01-01" })).toBe(false);

    // Different value types and kinds of values are never ordered.
    expect(holds(date, ">", { answerInteger: 1 })).toBe(false);
    expect(
      holds({ type: "Integer", value: "5" }, ">", { answerInteger: 1 }),
    ).toBe(false);
    // An unknown operator never holds.
    expect(
      holds(decimal, "~" as QuestionnaireEnableWhen["operator"], {
        answerDecimal: 1,
      }),
    ).toBe(false);
    // A condition must supply an answer value.
    expect(holds(decimal, "=", {})).toBe(false);
  });

  it("matches codings by system and code", () => {
    const answers = new Map([
      [
        "c",
        [{ type: "Coding", value: { system: "s", code: "a", display: "A" } }],
      ],
    ]);
    expect(
      evaluateCondition(
        {
          question: "c",
          operator: "=",
          answerCoding: { system: "s", code: "a" },
        },
        answers,
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        {
          question: "c",
          operator: "=",
          answerCoding: { system: "t", code: "a" },
        },
        answers,
      ),
    ).toBe(false);
  });

  it("enables items from answers, ignoring answers of disabled items", () => {
    const none = computeEnabled(doc.items, new Map());
    expect(uids(["cigarettes", "mood-detail"]).some((u) => none.has(u))).toBe(
      false,
    );

    const smoker = computeEnabled(
      doc.items,
      new Map([["smoker", [{ type: "Boolean", value: true }]]]),
    );
    expect(smoker.has(at(uids(["cigarettes"]), 0))).toBe(true);

    const bad = computeEnabled(
      doc.items,
      new Map([
        [
          "mood",
          [
            {
              type: "Coding",
              value: { system: "http://example.org/mood", code: "bad" },
            },
          ],
        ],
      ]),
    );
    expect(bad.has(at(uids(["mood-detail"]), 0))).toBe(true);
  });

  it("starts from initial values and initially selected options", () => {
    expect(initialAnswers(at(doc.items, 1).data)).toEqual([
      {
        type: "Coding",
        value: { system: "http://example.org/mood", code: "ok", display: "OK" },
      },
    ]);
    expect(
      initialAnswers({
        linkId: "x",
        type: "string",
        initial: [{ valueString: "hi" }],
      }),
    ).toEqual([{ type: "String", value: "hi" }]);
  });

  it("collects the initial answers of nested items by linkId", () => {
    const answers = initialAnswerMap(
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        item: [
          {
            linkId: "group",
            type: "group",
            item: [
              {
                linkId: "name",
                type: "string",
                initial: [{ valueString: "Ada" }],
              },
              { linkId: "empty", type: "string" },
            ],
          },
          { linkId: "", type: "string", initial: [{ valueString: "lost" }] },
        ],
      }).items,
    );
    expect([...answers]).toEqual([
      ["name", [{ type: "String", value: "Ada" }]],
    ]);
  });
});

it("keeps cyclic items hidden even when their defaults satisfy each other", () => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: ["left", "right"].map((linkId) => ({
      linkId,
      type: "boolean",
      initial: [{ valueBoolean: true }],
      enableWhen: [
        {
          question: linkId === "left" ? "right" : "left",
          operator: "=",
          answerBoolean: true,
        },
      ],
    })),
  }).items;
  expect(computeEnabled(items, initialAnswerMap(items)).size).toBe(0);
  expect([
    ...previewEnablement(items, initialAnswerMap(items)).values(),
  ]).toEqual(["notEvaluated", "notEvaluated"]);
});

it("propagates hidden answers through chains longer than twenty items", () => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: Array.from({ length: 25 }, (_, index) => ({
      linkId: `q-${index}`,
      type: "boolean",
      initial: [{ valueBoolean: true }],
      enableWhen: [
        { question: `q-${index - 1}`, operator: "=", answerBoolean: true },
      ],
    })),
  }).items;
  expect(computeEnabled(items, initialAnswerMap(items)).size).toBe(0);
});

it("reports local findings on a cycle and an expression after validation", () => {
  const issues = validateQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "self",
        type: "boolean",
        enableWhen: [
          { question: "self", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "expression",
        type: "display",
        extension: [
          {
            url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
            valueExpression: { language: "text/fhirpath", expression: "false" },
          },
        ],
      },
    ],
  });
  expect(issues).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: "Questionnaire.item[0]",
        code: "anvil.enableWhen.dependency-cycle",
      }),
      expect.objectContaining({
        path: "Questionnaire.item[1]",
        code: "anvil.enableWhen.expression-unevaluated",
        severity: "info",
      }),
    ]),
  );
});

it("preserves uncertainty in broken conditions and resolves decisive all and any results", () => {
  const broken = {
    question: "missing",
    operator: "exists",
    answerBoolean: false,
  } as const;
  const answered = {
    question: "known",
    operator: "=",
    answerBoolean: true,
  } as const;
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "known", type: "boolean" },
      { linkId: "broken", type: "display", enableWhen: [broken] },
      { linkId: "noMode", type: "display", enableWhen: [answered, answered] },
      {
        linkId: "any",
        type: "display",
        enableBehavior: "any",
        enableWhen: [answered, broken],
      },
      {
        linkId: "all",
        type: "display",
        enableBehavior: "all",
        enableWhen: [answered, broken],
      },
      {
        linkId: "different",
        type: "display",
        enableWhen: [{ ...answered, operator: "!=" }],
      },
    ],
  }).items;
  const states = (answers: Map<string, PreviewAnswer[]>) => [
    ...previewEnablement(items, answers).values(),
  ];
  expect(states(new Map())).toEqual([
    "enabled",
    "notEvaluated",
    "notEvaluated",
    "notEvaluated",
    "disabled",
    "enabled",
  ]);
  expect(
    states(new Map([["known", [{ type: "Boolean", value: true }]]])),
  ).toEqual([
    "enabled",
    "notEvaluated",
    "notEvaluated",
    "enabled",
    "notEvaluated",
    "disabled",
  ]);
  expect(
    states(new Map([["known", [{ type: "Boolean", value: false }]]])),
  ).toEqual([
    "enabled",
    "notEvaluated",
    "notEvaluated",
    "notEvaluated",
    "disabled",
    "enabled",
  ]);
});

it("compares temporal precision and quantity units without guessing", () => {
  const cases: Array<
    [PreviewAnswer, QuestionnaireEnableWhen, QuestionnaireItem["type"], string]
  > = [
    [
      { type: "Date", value: "2020" },
      { question: "q", operator: "<", answerDate: "2020-05-01" },
      "date",
      "notEvaluated",
    ],
    [
      { type: "DateTime", value: "2024-03-01T12:00:00.1234Z" },
      {
        question: "q",
        operator: ">",
        answerDateTime: "2024-03-01T13:00:00.1233+01:00",
      },
      "dateTime",
      "enabled",
    ],
    [
      {
        type: "Quantity",
        value: { value: 80, system: "urn:local", code: "kg" },
      },
      {
        question: "q",
        operator: ">",
        answerQuantity: { value: 60, code: "kg" },
      },
      "quantity",
      "notEvaluated",
    ],
    [
      {
        type: "Quantity",
        value: { value: 80, system: "urn:local", code: "kg" },
      },
      {
        question: "q",
        operator: ">",
        answerQuantity: { value: 60, system: "urn:local", code: "lb" },
      },
      "quantity",
      "notEvaluated",
    ],
    [
      { type: "Quantity", value: { system: "urn:local", code: "kg" } },
      {
        question: "q",
        operator: "=",
        answerQuantity: { value: 60, system: "urn:local", code: "kg" },
      },
      "quantity",
      "disabled",
    ],
    [
      { type: "Coding", value: { system: "s", code: "red" } },
      { question: "q", operator: "=", answerCoding: { code: "red" } },
      "choice",
      "disabled",
    ],
  ];
  for (const [answer, condition, type, expected] of cases) {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "q", type },
        { linkId: "target", type: "display", enableWhen: [condition] },
      ],
    }).items;
    expect(
      previewEnablement(items, new Map([["q", [answer]]])).get(
        at(items, 1).uid,
      ),
    ).toBe(expected);
  }
});

it.each([
  [
    "rejects an ordered observation with a comparator",
    { value: 80, comparator: ">", system: "urn:units", code: "kg" },
    ">",
    { value: 60, system: "urn:units", code: "kg" },
    "notEvaluated",
  ],
  [
    "rejects an authored bound with a comparator",
    { value: 80, system: "urn:units", code: "kg" },
    "=",
    { value: 80, comparator: ">", system: "urn:units", code: "kg" },
    "notEvaluated",
  ],
  [
    "rejects an ordered observation without a magnitude",
    { system: "urn:units", code: "kg" },
    ">",
    { value: 60, system: "urn:units", code: "kg" },
    "notEvaluated",
  ],
  [
    "matches equal uncoded quantities with the same unit",
    { value: 80, unit: "kg" },
    "=",
    { value: 80, unit: "kg" },
    "enabled",
  ],
  [
    "keeps uncoded units distinct for inequality",
    { value: 80, unit: "kg" },
    "!=",
    { value: 80, unit: "lb" },
    "enabled",
  ],
  [
    "does not treat a partially coded bound as an uncoded match",
    { value: 80, unit: "kg" },
    "=",
    { value: 80, unit: "kg", system: "urn:units" },
    "disabled",
  ],
  [
    "leaves a coded answer against an uncoded bound unevaluated",
    { value: 80, unit: "kg", system: "urn:units", code: "kg" },
    "=",
    { value: 80, unit: "kg" },
    "notEvaluated",
  ],
  [
    "leaves an uncoded answer against a coded bound unevaluated for inequality",
    { value: 80, unit: "kg" },
    "!=",
    { value: 80, unit: "kg", system: "urn:units", code: "kg" },
    "notEvaluated",
  ],
] as const)("Quantity Preview %s", (_label, value, operator, bound, state) => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "q", type: "quantity" },
      {
        linkId: "target",
        type: "display",
        enableWhen: [{ question: "q", operator, answerQuantity: bound }],
      },
    ],
  }).items;
  expect(
    previewEnablement(
      items,
      new Map([["q", [{ type: "Quantity", value }]]]),
    ).get(at(items, 1).uid),
  ).toBe(state);
});

it.each([
  ["12:59:59.9", "<", "12:59:60", "enabled"],
  ["12:59:60", "<", "13:00:00", "enabled"],
  ["13:00:00", "<", "12:59:60", "disabled"],
  ["12:59:60", "=", "13:00:00", "disabled"],
  ["12:59:60", "=", "12:59:60", "enabled"],
  ["12:59:60.0", "<", "13:00:00", "notEvaluated"],
  ["12:59:59", "<", "12:59:60.0", "notEvaluated"],
  ["11:30:00.0", "<", "11:30:00", "notEvaluated"],
  ["11:30:00", "=", "11:30:00.0", "notEvaluated"],
  ["11:30:00.1", "!=", "11:30:00.10", "notEvaluated"],
  ["11:30:00.19", "<", "11:30:00.2", "enabled"],
  ["11:30:00.0", "=", "11:30:00.0", "enabled"],
] as const)(
  "evaluates time %s %s %s as %s",
  (value, operator, bound, state) => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "time", type: "time" },
        {
          linkId: "branch",
          type: "display",
          enableWhen: [{ question: "time", operator, answerTime: bound }],
        },
      ],
    }).items;
    const answers = new Map<string, PreviewAnswer[]>([
      ["time", [{ type: "Time", value }]],
    ]);
    expect(previewEnablement(items, answers).get(at(items, 1).uid)).toBe(state);
  },
);

it.each([
  ["2026-06-30T23:59:60Z", "<", "2026-07-01T01:00:00+01:00", "enabled"],
  ["2026-06-30T23:59:60Z", "=", "2026-07-01T00:59:60+01:00", "enabled"],
  ["2026-06-30T11:30:00.0Z", "=", "2026-06-30T12:30:00+01:00", "notEvaluated"],
  ["2026-06-30", "<", "2026-07-01T00:00:00Z", "notEvaluated"],
] as const)(
  "evaluates dateTime %s %s %s as %s",
  (value, operator, bound, state) => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "time", type: "dateTime" },
        {
          linkId: "branch",
          type: "display",
          enableWhen: [{ question: "time", operator, answerDateTime: bound }],
        },
      ],
    }).items;
    const answers = new Map<string, PreviewAnswer[]>([
      ["time", [{ type: "DateTime", value }]],
    ]);
    expect(previewEnablement(items, answers).get(at(items, 1).uid)).toBe(state);
  },
);

it("leaves occurrence-dependent references unresolved without flattening repeated answers", () => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "visits",
        type: "group",
        repeats: true,
        item: [{ linkId: "score", type: "integer" }],
      },
      {
        linkId: "notice",
        type: "display",
        enableWhen: [{ question: "score", operator: ">", answerInteger: 2 }],
      },
      { linkId: "choices", type: "choice", repeats: true },
      {
        linkId: "anyChoice",
        type: "display",
        enableWhen: [
          { question: "choices", operator: "exists", answerBoolean: true },
        ],
      },
    ],
  }).items;
  const states = previewEnablement(
    items,
    new Map([
      ["score", [{ type: "Integer", value: 3 }]],
      [
        "choices",
        [
          { type: "Coding", value: { code: "red" } },
          { type: "Coding", value: { code: "blue" } },
        ],
      ],
    ]),
  );
  expect(states.get(at(items, 1).uid)).toBe("notEvaluated");
  expect(states.get(at(items, 3).uid)).toBe("enabled");
});
it.each([
  ["2024-02-30T00:00:00Z", "2024-02-29T00:00:00Z", "notEvaluated"],
  ["2024-02-29T00:00:00+14:01", "2024-02-29T00:00:00Z", "notEvaluated"],
  ["2024-02-28T19:00:00-05:00", "2024-02-29T00:00:00Z", "enabled"],
  ["2024-02-29", "2024-02-29T00:00:00Z", "notEvaluated"],
] as const)("compares imported dateTime %s with %s", (value, bound, state) => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "when", type: "dateTime" },
      {
        linkId: "target",
        type: "display",
        enableWhen: [
          { question: "when", operator: "=", answerDateTime: bound },
        ],
      },
    ],
  }).items;
  expect(
    previewEnablement(
      items,
      new Map([["when", [{ type: "DateTime", value }]]]),
    ).get(at(items, 1).uid),
  ).toBe(state);
});

it.each([
  [{ reference: "Patient/example", display: "Different label" }, "enabled"],
  [{ reference: "Patient/other" }, "disabled"],
  [
    { identifier: { system: "urn:subjects", value: "example" } },
    "notEvaluated",
  ],
] as const)(
  "matches a Reference only against a concrete bound %j",
  (bound, state) => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "subject", type: "reference" },
        {
          linkId: "target",
          type: "display",
          enableWhen: [
            { question: "subject", operator: "=", answerReference: bound },
          ],
        },
      ],
    }).items;
    const answer = {
      type: "Reference",
      value: { reference: "Patient/example" },
    };
    expect(
      previewEnablement(items, new Map([["subject", [answer]]])).get(
        at(items, 1).uid,
      ),
    ).toBe(state);
  },
);
