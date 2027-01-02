//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  computeEnabled,
  fromQuestionnaire,
  initialAnswerMap,
  initialAnswers,
  previewEnablement,
  previewOccurrences,
  validateQuestionnaire,
  walkItems,
  type PreviewAnswer,
  type Quantity,
  type Questionnaire,
  type QuestionnaireEnableWhen,
  type QuestionnaireItem,
  UCUM_SYSTEM,
  UNIT_OPTION_URL,
} from "../src";
import { defined } from "../src/assert";
import { UNIT_VALUE_SET_URL } from "../src/standard/units";
import parity from "./fixtures/grove-parity.json";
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

/**
 * The Preview state of an item whose one condition refers to the repeating question `q`. A
 * quantity question offers kilograms in UCUM.
 */
const conditionState = (
  type: QuestionnaireItem["type"],
  condition: Partial<QuestionnaireEnableWhen>,
  ...answers: PreviewAnswer[]
) => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "q",
        type,
        repeats: true,
        ...(type === "quantity" && {
          extension: [
            {
              url: UNIT_OPTION_URL,
              valueCoding: { system: UCUM_SYSTEM, code: "kg" },
            },
          ],
        }),
      },
      {
        linkId: "dependent",
        type: "display",
        enableWhen: [{ question: "q", operator: "=", ...condition }],
      },
    ],
  }).items;
  return previewEnablement(items, new Map([["q", answers]])).get(
    at(items, 1).uid,
  );
};

describe("enableWhen evaluation", () => {
  it("compares answers by type", () => {
    const five = { type: "Integer", value: 5 };
    const state = (
      condition: Partial<QuestionnaireEnableWhen>,
      answers = [five],
    ) => conditionState("integer", condition, ...answers);
    expect(state({ operator: ">", answerInteger: 3 })).toBe("enabled");
    expect(state({ operator: "<=", answerInteger: 4 })).toBe("disabled");
    expect(state({ operator: "=", answerDecimal: 5 })).toBe("enabled");
    expect(state({ operator: "exists", answerBoolean: true })).toBe("enabled");
    expect(state({ operator: "exists", answerBoolean: false }, [])).toBe(
      "enabled",
    );
    expect(state({ operator: "!=", answerInteger: 1 }, [])).toBe("enabled");
    expect(state({ operator: "!=", answerInteger: 1 })).toBe("enabled");
  });

  it('treats "!=" as FHIR does: true unless an answer equals the value', () => {
    const notA = {
      question: "q",
      operator: "!=",
      answerString: "a",
    } as const;
    const state = (...values: string[]) =>
      conditionState(
        "string",
        notA,
        ...values.map((value) => ({ type: "String", value })),
      );
    expect(state()).toBe("enabled");
    expect(state("a")).toBe("disabled");
    expect(state("b")).toBe("enabled");
    expect(state("b", "a")).toBe("disabled");
    expect(state("b", "c")).toBe("enabled");
    // Every other operator stays false without an answer.
    for (const operator of ["=", ">", "<", ">=", "<="] as const)
      expect(conditionState("integer", { operator, answerInteger: 1 })).toBe(
        "disabled",
      );
    // An answer whose comparison is open decides nothing.
    expect(
      conditionState(
        "date",
        { operator: "!=", answerDate: "2026-03" },
        { type: "Date", value: "2026" },
      ),
    ).toBe("notEvaluated");
    // A condition that cannot refer to answers stays unevaluated.
    expect(conditionState("display", notA)).toBe("notEvaluated");
    expect(conditionState("integer", notA)).toBe("notEvaluated");
    expect(
      previewEnablement(
        fromQuestionnaire({
          resourceType: "Questionnaire",
          status: "draft",
          item: [{ linkId: "other", type: "display", enableWhen: [notA] }],
        }).items,
        new Map(),
      )
        .values()
        .next().value,
    ).toBe("notEvaluated");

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
    const gated = (answers: Map<string, PreviewAnswer[]>) =>
      previewEnablement(items, answers).get(at(items, 2).uid);
    // A disabled question contributes no answers.
    const disabled = new Map([
      ["gate", [{ type: "Boolean", value: false }]],
      ["q", [{ type: "String", value: "a" }]],
    ]);
    expect(gated(disabled)).toBe("enabled");
    expect(
      gated(
        new Map([...disabled, ["gate", [{ type: "Boolean", value: true }]]]),
      ),
    ).toBe("disabled");
    expect(gated(new Map())).toBe("enabled");
  });

  it("compares choice answers by Coding system and code", () => {
    const coding = (value: Record<string, unknown>) => ({
      type: "Coding",
      value,
    });
    const choice = (
      condition: Partial<QuestionnaireEnableWhen>,
      answer: PreviewAnswer,
    ) => conditionState("choice", { operator: "=", ...condition }, answer);
    // Systems compare character for character, so an empty system is not a missing one.
    expect(
      choice(
        { answerCoding: { code: "a" } },
        coding({ system: "", code: "a" }),
      ),
    ).toBe("disabled");
    expect(
      choice(
        { answerCoding: { system: "urn:a", code: "a" } },
        coding({ code: "a" }),
      ),
    ).toBe("disabled");
    // A bar or brackets are ordinary characters of a system or code.
    expect(
      choice(
        { answerCoding: { system: "urn:a|b", code: "c" } },
        coding({ system: "urn:a", code: "b|c" }),
      ),
    ).toBe("disabled");
    expect(
      choice(
        { answerCoding: { system: "urn:[a]", code: "b|c" } },
        coding({ system: "urn:[a]", code: "b|c" }),
      ),
    ).toBe("enabled");
    // A choice question takes Codings only, so other conditions have no outcome.
    expect(
      choice({ answerString: "Yes" }, { type: "String", value: "Yes" }),
    ).toBe("notEvaluated");
    expect(
      conditionState(
        "choice",
        { operator: ">", answerDate: "2024-01-01" },
        { type: "Time", value: "10:00:00" },
      ),
    ).toBe("notEvaluated");
  });

  it("compares an open-choice's free text and codes as different", () => {
    const state = (
      condition: Partial<QuestionnaireEnableWhen>,
      answer: PreviewAnswer,
    ) => conditionState("open-choice", { operator: "=", ...condition }, answer);
    const code = { type: "Coding", value: { system: "urn:a", code: "a" } };
    expect(state({ answerString: "a" }, code)).toBe("disabled");
    expect(
      state(
        { answerCoding: { system: "urn:a", code: "a" } },
        { type: "String", value: "a" },
      ),
    ).toBe("disabled");
    expect(state({ answerString: "a" }, { type: "String", value: "a" })).toBe(
      "enabled",
    );
  });

  it("shows no nested question for a quantity that states only a unit", () => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "q",
          type: "quantity",
          item: [{ linkId: "child", type: "string" }],
        },
      ],
    }).items;
    const state = (value: object) =>
      previewEnablement(
        items,
        new Map([["q", [{ type: "Quantity", value }]]]),
      ).get(at(at(items, 0).children, 0).uid);
    expect(state({ unit: "kg" })).toBe("disabled");
    expect(state({ value: 1, unit: "kg" })).toBe("enabled");
  });

  it("counts an answer without a value as an answer that no condition can read", () => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "q",
          type: "boolean",
          item: [{ linkId: "child", type: "string" }],
        },
        {
          linkId: "dependent",
          type: "display",
          enableWhen: [
            { question: "q", operator: "exists", answerBoolean: true },
          ],
        },
      ],
    }).items;
    const states = previewEnablement(
      items,
      new Map([["q", [{ type: "", value: undefined }]]]),
    );
    expect(states.get(at(at(items, 0).children, 0).uid)).toBe("enabled");
    expect(states.get(at(items, 1).uid)).toBe("disabled");
  });

  it.each(["calculatedExpression", "initialExpression"])(
    "leaves what depends on a question open whose answer comes from its %s",
    (name) => {
      const items = fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        item: [
          {
            linkId: "q",
            type: "boolean",
            extension: [
              {
                url: `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-${name}`,
                valueExpression: {
                  language: "text/fhirpath",
                  expression: "true",
                },
              },
            ],
            item: [{ linkId: "child", type: "string" }],
          },
          {
            linkId: "dependent",
            type: "display",
            enableWhen: [{ question: "q", operator: "=", answerBoolean: true }],
          },
        ],
      }).items;
      const states = (...answers: PreviewAnswer[]) => {
        const all = previewEnablement(items, new Map([["q", answers]]));
        return [at(at(items, 0).children, 0), at(items, 1)].map(({ uid }) =>
          all.get(uid),
        );
      };
      expect(states()).toEqual(["notEvaluated", "notEvaluated"]);
      // Grove replaces or clears the answer of a calculated question, but not one of an initial expression.
      expect(states({ type: "Boolean", value: false })).toEqual(
        name === "calculatedExpression" ?
          ["notEvaluated", "notEvaluated"]
        : ["enabled", "disabled"],
      );
    },
  );

  it("orders comparable numbers, quantities and dates", () => {
    const types: Record<string, QuestionnaireItem["type"]> = {
      Decimal: "decimal",
      Integer: "integer",
      Quantity: "quantity",
      Date: "date",
    };
    const holds = (
      answer: PreviewAnswer,
      operator: QuestionnaireEnableWhen["operator"],
      expected: Partial<QuestionnaireEnableWhen>,
    ) =>
      conditionState(
        types[answer.type] ?? "string",
        { operator, ...expected },
        answer,
      );
    const decimal = { type: "Decimal", value: 2.5 };
    expect(holds(decimal, ">=", { answerDecimal: 2.5 })).toBe("enabled");
    expect(holds(decimal, "<", { answerDecimal: 3 })).toBe("enabled");
    expect(holds(decimal, "<", { answerDecimal: 2 })).toBe("disabled");
    expect(holds(decimal, ">=", { answerDecimal: 3 })).toBe("disabled");

    const unit = { system: "http://unitsofmeasure.org", code: "kg" };
    const quantity = { type: "Quantity", value: { value: 70, ...unit } };
    expect(
      holds(quantity, ">", { answerQuantity: { value: 60, ...unit } }),
    ).toBe("enabled");
    expect(holds(quantity, "<=", { answerQuantity: { value: 60 } })).toBe(
      "notEvaluated",
    );
    expect(holds(quantity, ">", { answerQuantity: {} })).toBe("notEvaluated");
    // A coded unit never matches an uncoded one.
    expect(
      holds(quantity, "=", { answerQuantity: { value: 70, unit: "kg" } }),
    ).toBe("disabled");
    expect(
      holds({ type: "Quantity", value: "70 kg" }, ">", {
        answerQuantity: { value: 60 },
      }),
    ).toBe("notEvaluated");
    expect(
      holds({ type: "Quantity", value: { value: 3 } }, ">", {
        answerQuantity: { unit: "kg" },
      }),
    ).toBe("notEvaluated");

    const date = { type: "Date", value: "2024-05-01" };
    expect(holds(date, ">", { answerDate: "2024-01-01" })).toBe("enabled");
    expect(holds(date, "<", { answerDate: "2024-01-01" })).toBe("disabled");
    expect(holds(date, "<=", { answerDate: "2024-05-01" })).toBe("enabled");
    expect(holds(date, ">=", { answerDate: "2025-01-01" })).toBe("disabled");

    // Different value types and malformed answers are never ordered.
    expect(holds(date, ">", { answerInteger: 1 })).toBe("notEvaluated");
    expect(
      holds({ type: "Date", value: 20260101 }, ">", {
        answerDate: "2025-01-01",
      }),
    ).toBe("notEvaluated");
    expect(
      holds({ type: "Integer", value: "5" }, ">", { answerInteger: 1 }),
    ).toBe("notEvaluated");
    // An unknown operator is not evaluated.
    expect(
      holds(decimal, "~" as QuestionnaireEnableWhen["operator"], {
        answerDecimal: 1,
      }),
    ).toBe("notEvaluated");
    // A condition must supply an answer value.
    expect(holds(decimal, "=", {})).toBe("notEvaluated");
  });

  it("matches codings by system and code", () => {
    const answer = {
      type: "Coding",
      value: { system: "s", code: "a", display: "A" },
    };
    expect(
      conditionState(
        "choice",
        { operator: "=", answerCoding: { system: "s", code: "a" } },
        answer,
      ),
    ).toBe("enabled");
    expect(
      conditionState(
        "choice",
        { operator: "=", answerCoding: { system: "t", code: "a" } },
        answer,
      ),
    ).toBe("disabled");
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

  it("reads the starting answers that Grove reads", () => {
    const system = "http://unitsofmeasure.org";
    const kg = { system, code: "kg", unit: "kg" };
    const start = (item: Partial<QuestionnaireItem>) =>
      initialAnswers({ linkId: "x", type: "string", ...item }).map(
        ({ value }) => value,
      );
    const quantity = (
      value: Quantity,
      ...codes: string[]
    ): Partial<QuestionnaireItem> => ({
      type: "quantity",
      initial: [{ valueQuantity: value }],
      extension: codes.map((code) => ({
        url: UNIT_OPTION_URL,
        valueCoding: { system, code },
      })),
    });
    expect(
      start({
        repeats: true,
        initial: [{ valueString: "a" }, { valueString: "b" }],
      }),
    ).toEqual(["a"]);
    expect(
      start({
        type: "integer",
        answerOption: [{ valueInteger: 2, initialSelected: true }],
      }),
    ).toEqual([]);
    expect(
      start({ type: "open-choice", initial: [{ valueString: "Other" }] }),
    ).toEqual([]);
    expect(start(quantity(kg))).toEqual([]);
    expect(start(quantity({ value: 5, ...kg }))).toEqual([{ value: 5 }]);
    expect(start(quantity({ value: 5 }, "kg"))).toEqual([{ value: 5, ...kg }]);
    expect(start(quantity({ value: 5, ...kg }, "g", "kg"))).toEqual([
      { value: 5, unit: "g" },
    ]);
    expect(
      start({ type: "time", initial: [{ valueTime: "12:00:00.10" }] }),
    ).toEqual(["12:00:00.1"]);
    expect(
      start({ type: "time", initial: [{ valueTime: "12:00:00.0" }] }),
    ).toEqual(["12:00:00"]);
    expect(
      start({ type: "time", initial: [{ valueTime: "09:00:00.1234567891" }] }),
    ).toEqual(["09:00:00.123456789"]);
  });

  it("starts with the option that a Coding without a system names", () => {
    const code = "red";
    const start = (...systems: Array<string | undefined>) =>
      initialAnswers(
        {
          linkId: "x",
          type: "choice",
          answerValueSet: "#v",
          initial: [{ valueCoding: { code } }],
        },
        {
          contained: [
            {
              resourceType: "ValueSet",
              id: "v",
              compose: {
                include: systems.map((system) => ({
                  system,
                  concept: [{ code }],
                })),
              },
            },
          ],
        },
      ).map(({ value }) => value);
    expect(start("urn:a")).toEqual([{ system: "urn:a", code }]);
    expect(start("urn:a", undefined)).toEqual([{ code }]);
  });

  it("starts with the option of the value set's expansion, in the option's spelling", () => {
    const start = (code: string | undefined, system?: string) =>
      initialAnswers(
        {
          linkId: "x",
          type: "choice",
          answerValueSet: "#v",
          initial: [{ valueCoding: { system, code, display: "A" } }],
        },
        {
          contained: [
            {
              resourceType: "ValueSet",
              id: "v",
              compose: {
                include: [{ system: "urn:a", concept: [{ code: "x" }] }],
              },
              expansion: {
                contains: [
                  { system: "urn:b", code: "x" },
                  { system: "urn:b", code: "\u00e9" },
                ],
              },
            },
          ],
        },
      ).map(({ value }) => value);
    expect(start("x")).toEqual([{ system: "urn:b", code: "x", display: "A" }]);
    expect(start("e\u0301", "urn:b")).toEqual([
      { system: "urn:b", code: "\u00e9", display: "A" },
    ]);
    expect(start(undefined)).toEqual([]);
  });

  it("reads the first level of an expansion, as Grove does", () => {
    const [answer] = initialAnswers(
      {
        linkId: "x",
        type: "choice",
        answerValueSet: "#v",
        initial: [{ valueCoding: { code: "x" } }],
      },
      {
        contained: [
          {
            resourceType: "ValueSet",
            id: "v",
            expansion: {
              contains: [
                {
                  system: "urn:a",
                  code: "x",
                  contains: [{ system: "urn:b", code: "x" }],
                },
              ],
            },
          },
        ],
      },
    );
    expect(answer?.value).toEqual({ system: "urn:a", code: "x" });
  });

  it.each([
    [{ code: "red" }, "=", "notEvaluated"],
    [{ code: "red" }, "exists", "enabled"],
    [{ system: "urn:colors", code: "\u03a9" }, "=", "notEvaluated"],
    [{ system: "urn:colors", code: "red" }, "=", "enabled"],
  ] as const)(
    "leaves a Coding open that an external value set can complete, %o %s",
    (valueCoding, operator, state) => {
      const items = fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        item: [
          {
            linkId: "a",
            type: "choice",
            answerValueSet: "https://example.org/colors",
            initial: [{ valueCoding }],
          },
          {
            linkId: "b",
            type: "display",
            enableWhen: [
              {
                question: "a",
                operator,
                ...(operator === "exists" ?
                  { answerBoolean: true }
                : { answerCoding: { system: "urn:colors", code: "red" } }),
              },
            ],
          },
        ],
      }).items;
      expect(
        previewEnablement(items, initialAnswerMap(items, {})).get(
          at(items, 1).uid,
        ),
      ).toBe(state);
    },
  );

  it("leaves an answer in the unit of an unknown value set open", () => {
    const system = "http://unitsofmeasure.org";
    const root = {
      contained: [
        {
          resourceType: "ValueSet",
          id: "v",
          compose: { include: [{ system, concept: [{ code: "kg" }] }] },
        },
      ],
    };
    const { items } = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "a",
          type: "quantity",
          extension: [{ url: UNIT_VALUE_SET_URL, valueCanonical: "#v" }],
          initial: [{ valueQuantity: { value: 5 } }],
        },
        {
          linkId: "b",
          type: "display",
          enableWhen: [
            {
              question: "a",
              operator: "=",
              answerQuantity: { value: 5, system, code: "kg" },
            },
          ],
        },
      ],
    });
    const b = at(items, 1).uid;
    expect(
      previewEnablement(items, initialAnswerMap(items, root), root).get(b),
    ).toBe("enabled");
    expect(
      previewEnablement(items, initialAnswerMap(items, undefined)).get(b),
    ).toBe("notEvaluated");
  });

  it("starts an option once when two Codings name it", () => {
    const item: QuestionnaireItem = {
      linkId: "x",
      type: "choice",
      repeats: true,
      answerOption: [{ valueCoding: { system: "urn:colors", code: "red" } }],
      initial: [
        { valueCoding: { code: "red" } },
        { valueCoding: { system: "urn:colors", code: "red" } },
      ],
    };
    expect(initialAnswers(item)).toEqual([
      { type: "Coding", value: { system: "urn:colors", code: "red" } },
    ]);
  });

  it("starts a dateTime at the second that Grove's instant falls into", () => {
    const start = (valueDateTime: string) =>
      initialAnswers({
        linkId: "x",
        type: "dateTime",
        initial: [{ valueDateTime }],
      });
    const newYear = start("2017-01-01T00:00:00Z");
    expect(start("2016-12-31T23:59:60Z")).toEqual(newYear);
    expect(start("2016-12-31T23:59:60.0Z")).toEqual(newYear);
    expect(start("2016-12-31T23:59:59.999999999Z")).toEqual(newYear);
    expect(start("2016-12-31T23:59:59.999999Z")).toEqual(
      start("2016-12-31T23:59:59Z"),
    );
  });

  it.each([
    ["America/Los_Angeles", "9999-12-31T23:59:59-14:00"],
    ["America/Los_Angeles", "0001-01-01T00:00:00Z"],
  ])(
    "keeps a dateTime whose year in %s has no four digits, %s",
    (zone, value) => {
      vi.stubEnv("TZ", zone);
      try {
        expect(
          initialAnswers({
            linkId: "x",
            type: "dateTime",
            initial: [{ valueDateTime: value }],
          }),
        ).toEqual([{ type: "DateTime", value }]);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("evaluates an item with very many conditions", () => {
    const { items } = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "t",
          type: "display",
          enableBehavior: "any",
          enableWhen: Array.from({ length: 130_000 }, () => ({
            question: "s",
            operator: "exists" as const,
            answerBoolean: true,
          })),
        },
        { linkId: "s", type: "boolean" },
      ],
    });
    expect(at(previewOccurrences(items), 0).state).toBe("disabled");
  });

  it("compares the time of an option as Grove records it", () => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "q",
          type: "choice",
          answerOption: [{ valueTime: "11:30:00.0" }],
        },
        {
          linkId: "dependent",
          type: "display",
          enableWhen: [
            { question: "q", operator: "=", answerTime: "11:30:00" },
          ],
        },
      ],
    }).items;
    const answers = new Map([["q", [{ type: "Time", value: "11:30:00.0" }]]]);
    expect(previewEnablement(items, answers).get(at(items, 1).uid)).toBe(
      "enabled",
    );
  });

  it("warns about a starting value that Grove does not use as stated", () => {
    const system = "http://unitsofmeasure.org";
    const units = (...codes: string[]) =>
      codes.map((code) => ({
        url: UNIT_OPTION_URL,
        valueCoding: { system, code },
      }));
    const initial = [{ valueQuantity: { value: 5, system, code: "kg" } }];
    const items: QuestionnaireItem[] = [
      {
        linkId: "a",
        type: "string",
        repeats: true,
        initial: [{ valueString: "a" }, { valueString: "b" }],
      },
      {
        linkId: "b",
        type: "integer",
        answerOption: [
          { valueInteger: 1 },
          { valueInteger: 2, initialSelected: true },
        ],
      },
      { linkId: "c", type: "open-choice", initial: [{ valueString: "Other" }] },
      { linkId: "d", type: "quantity", initial, extension: units("g", "kg") },
      { linkId: "e", type: "quantity", initial, extension: units("kg") },
      {
        linkId: "f",
        type: "dateTime",
        initial: [{ valueDateTime: "2026-01-01T01:00:00.5Z" }],
      },
      {
        linkId: "g",
        type: "dateTime",
        initial: [{ valueDateTime: "2026-01-01T01:00:00Z" }],
      },
      {
        linkId: "h",
        type: "quantity",
        initial: [{ valueQuantity: { value: 5, comparator: "<" } }],
      },
      {
        linkId: "i",
        type: "attachment",
        initial: [{ valueAttachment: { url: "https://example.org/a" } }],
      },
      {
        linkId: "j",
        type: "choice",
        answerOption: [{ valueCoding: { system: "urn:color", code: "red" } }],
        initial: [
          { valueCoding: { system: "urn:color", code: "red" } },
          { valueCoding: { system: "urn:color", code: "green" } },
        ],
      },
      {
        linkId: "k",
        type: "choice",
        answerValueSet: "http://example.org/ValueSet/colors",
        initial: [{ valueCoding: { system: "urn:color", code: "green" } }],
      },
      { linkId: "l", type: "time", initial: [{ valueTime: "12:00:00.10" }] },
      { linkId: "m", type: "time", initial: [{ valueTime: "12:00:00.1" }] },
      {
        linkId: "n",
        type: "choice",
        answerOption: [{ valueTime: "12:00:00.100", initialSelected: true }],
      },
    ];
    const refused =
      "Grove cannot open a questionnaire with this starting value.";
    const omitted =
      "Grove does not use this starting value, and neither does Preview.";
    expect(
      validateQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        item: items,
      })
        .filter(({ code }) => code === "anvil.initial.not-used")
        .map(({ severity, path, message }) => [severity, path, message]),
    ).toEqual([
      ["warning", "Questionnaire.item[0].initial[1]", omitted],
      ["warning", "Questionnaire.item[1].answerOption[1]", omitted],
      ["warning", "Questionnaire.item[2].initial[0]", omitted],
      [
        "warning",
        "Questionnaire.item[3].initial[0]",
        "Grove starts without the unit of this starting value, and so does Preview.",
      ],
      [
        "warning",
        "Questionnaire.item[5].initial[0]",
        "Grove starts without the fraction of a second of this starting value, and so does Preview.",
      ],
      [
        "warning",
        "Questionnaire.item[7].initial[0]",
        "Grove starts without the comparator of this starting value, and so does Preview.",
      ],
      ["warning", "Questionnaire.item[8].initial[0]", refused],
      ["warning", "Questionnaire.item[9].initial[1]", refused],
      [
        "warning",
        "Questionnaire.item[11].initial[0]",
        "Grove starts without part of the fraction of a second of this starting value, and so does Preview.",
      ],
      [
        "warning",
        "Questionnaire.item[13].answerOption[0]",
        "Grove starts without part of the fraction of a second of this starting value, and so does Preview.",
      ],
    ]);
  });

  it.each([
    { timeZone: "UTC", expected: "2026-01-01T01:00:00Z" },
    { timeZone: "America/Los_Angeles", expected: "2025-12-31T17:00:00-08:00" },
    { timeZone: "Asia/Kolkata", expected: "2026-01-01T06:30:00+05:30" },
  ])("starts a dateTime in $timeZone", ({ timeZone, expected }) => {
    vi.stubEnv("TZ", timeZone);
    try {
      expect(
        initialAnswers({
          linkId: "x",
          type: "dateTime",
          initial: [{ valueDateTime: "2026-01-01T01:00:00.5Z" }],
        }),
      ).toEqual([{ type: "DateTime", value: expected }]);
    } finally {
      vi.unstubAllEnvs();
    }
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
      {},
    );
    expect([...answers]).toEqual([
      ["name", [{ type: "String", value: "Ada" }]],
    ]);
  });
});

it("leaves a condition open when the starting answer was read without the value set", () => {
  const questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "colors",
        compose: { include: [{ system: "urn:c", concept: [{ code: "red" }] }] },
      },
    ],
    item: [
      {
        linkId: "color",
        type: "choice",
        answerValueSet: "#colors",
        initial: [{ valueCoding: { code: "red" } }],
      },
      {
        linkId: "why",
        type: "string",
        enableWhen: [
          {
            question: "color",
            operator: "=",
            answerCoding: { system: "urn:c", code: "red" },
          },
        ],
      },
    ],
  } as Questionnaire;
  const { items, root } = fromQuestionnaire(questionnaire);
  const why = items[1]?.uid ?? "";
  const stateWith = (answers: ReturnType<typeof initialAnswerMap>) =>
    previewEnablement(items, answers, root).get(why);
  expect(stateWith(initialAnswerMap(items, {}))).toBe("notEvaluated");
  expect(stateWith(initialAnswerMap(items, root))).toBe("enabled");
});

it("reads the answers of a stored response as they are", () => {
  const sdc = "http://hl7.org/fhir/uv/sdc/StructureDefinition";
  const { items, root } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "score",
        type: "integer",
        extension: [
          {
            url: `${sdc}/sdc-questionnaire-calculatedExpression`,
            valueExpression: { language: "text/fhirpath", expression: "12" },
          },
        ],
        item: [{ linkId: "reason", type: "string" }],
      },
      {
        linkId: "weight",
        type: "quantity",
        extension: [
          {
            url: UNIT_OPTION_URL,
            valueCoding: { system: "urn:u", code: "kg" },
          },
        ],
      },
      {
        linkId: "color",
        type: "choice",
        answerValueSet: "http://example.org/colors",
      },
      {
        linkId: "high",
        type: "display",
        enableWhen: [{ question: "score", operator: ">", answerInteger: 10 }],
      },
      {
        linkId: "heavy",
        type: "display",
        enableWhen: [
          {
            question: "weight",
            operator: "=",
            answerQuantity: { value: 80, system: "urn:u", code: "kg" },
          },
        ],
      },
      {
        linkId: "red",
        type: "display",
        enableWhen: [
          {
            question: "color",
            operator: "=",
            answerCoding: { system: "urn:c", code: "red" },
          },
        ],
      },
    ],
  });
  const answers: Record<string, PreviewAnswer[]> = {
    score: [{ type: "Integer", value: 12 }],
    weight: [{ type: "Quantity", value: { value: 80 } }],
    color: [{ type: "Coding", value: { code: "red" } }],
  };
  const states = (recorded: boolean) => {
    const [score, , , ...rest] = previewOccurrences(items, {
      root,
      recorded,
      answers: ({ item }) => answers[item.data.linkId],
    });
    return [score?.children[0], ...rest].map((each) => each?.state);
  };
  expect(states(false)).toEqual([
    "notEvaluated",
    "notEvaluated",
    "enabled",
    "notEvaluated",
  ]);
  expect(states(true)).toEqual(["enabled", "enabled", "disabled", "disabled"]);
});

it.each<[string, Partial<QuestionnaireItem>, PreviewAnswer[], boolean]>([
  [
    "an answer of a type its options do not have",
    { type: "choice", answerOption: [{ valueInteger: 1 }] },
    [{ type: "Coding", value: { system: "urn:c", code: "a" } }],
    false,
  ],
  [
    "a decimal answer of an integer question",
    { type: "integer" },
    [{ type: "Decimal", value: 1.5 }],
    false,
  ],
  [
    "the first answer that counts",
    { type: "integer" },
    [
      { type: "String", value: "one" },
      { type: "Integer", value: 1 },
    ],
    true,
  ],
  [
    "a quantity without a number",
    { type: "quantity" },
    [{ type: "Quantity", value: { unit: "kg" } }],
    true,
  ],
])(
  "counts the answers of a stored response as Grove does: %s",
  (_name, question, answers, counts) => {
    const { items } = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "q",
          ...question,
          item: [{ linkId: "beneath", type: "string" }],
        },
        {
          linkId: "after",
          type: "string",
          enableWhen: [
            { question: "q", operator: "exists", answerBoolean: true },
          ],
        },
      ],
    } as Questionnaire);
    const [first, second] = previewOccurrences(items, {
      recorded: true,
      answers: ({ item }) => (item.data.linkId === "q" ? answers : undefined),
    });
    expect(second?.state).toBe(counts ? "enabled" : "disabled");
    // Any answer has its questions beneath it, also one that does not count.
    expect(first?.children[0]?.state).toBe("enabled");
    expect(first?.answers).toHaveLength(answers.length);
  },
);

it("reads no stored answer beneath one that does not count", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "name",
        type: "string",
        item: [
          {
            linkId: "smoke",
            type: "boolean",
            item: [
              {
                linkId: "habits",
                type: "group",
                repeats: true,
                item: [{ linkId: "amount", type: "integer" }],
              },
            ],
          },
        ],
      },
      {
        linkId: "why",
        type: "string",
        enableWhen: [{ question: "amount", operator: ">", answerInteger: 10 }],
      },
    ],
  });
  const answers: Record<string, PreviewAnswer[]> = {
    name: [{ type: "String", value: "Ada" }],
    smoke: [{ type: "", value: undefined }],
    amount: [{ type: "Integer", value: 15 }],
  };
  const [name, why] = previewOccurrences(items, {
    recorded: true,
    groupInstances: () => ["one", "two"],
    answers: ({ item }) => answers[item.data.linkId],
  });
  const habits = name?.children[0]?.children ?? [];
  expect(habits.map(({ state }) => state)).toEqual(["enabled"]);
  expect(habits[0]?.children[0]).toMatchObject({
    state: "enabled",
    answers: [],
  });
  expect(why?.state).toBe("disabled");
});

it("compares the written fraction of a stored time and the shortened one of the form", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "time",
        type: "choice",
        answerOption: [{ valueTime: "12:00:00.10", initialSelected: true }],
      },
      {
        linkId: "why",
        type: "string",
        enableWhen: [
          { question: "time", operator: "=", answerTime: "12:00:00.1" },
        ],
      },
    ],
  });
  const stateWith = (recorded: boolean) =>
    previewOccurrences(items, {
      recorded,
      answers: ({ item }) =>
        item.data.linkId === "time" ?
          [{ type: "Time", value: "12:00:00.10" }]
        : undefined,
    })[1]?.state;
  expect([stateWith(false), stateWith(true)]).toEqual([
    "enabled",
    "notEvaluated",
  ]);
});

it("accepts any text as the key of an answer or a group", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "q",
        type: "string",
        repeats: true,
        item: [
          {
            linkId: "g",
            type: "group",
            repeats: true,
            item: [{ linkId: "note", type: "string" }],
          },
        ],
      },
    ],
  });
  const [q] = previewOccurrences(items, {
    groupInstances: () => ["\udc00"],
    answers: ({ item }) =>
      item.data.linkId === "q" ?
        [
          { type: "String", value: "a", key: "\ud800" },
          { type: "String", value: "b", key: "\ud801" },
          { type: "String", value: "c", key: "\\ud800" },
          { type: "String", value: "d", key: "%ud800" },
        ]
      : undefined,
  });
  expect(q?.children.map(({ state }) => state)).toEqual([
    "enabled",
    "enabled",
    "enabled",
    "enabled",
  ]);
  expect(new Set(q?.children.map(({ key }) => key)).size).toBe(4);
});

it("gives an answer without a key a key that no supplied key has", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "q",
        type: "string",
        repeats: true,
        item: [{ linkId: "child", type: "string" }],
      },
      {
        linkId: "why",
        type: "string",
        enableWhen: [{ question: "child", operator: "=", answerString: "yes" }],
      },
    ],
  });
  const occurrences = previewOccurrences(items, {
    recorded: true,
    answers: ({ item, key }) => {
      if (item.data.linkId === "q")
        return [
          { type: "String", value: "a", key: "1" },
          { type: "String", value: "b" },
          { type: "String", value: "c", key: "1" },
        ];
      return item.data.linkId === "child" && key.includes("@answer:1/") ?
          [{ type: "String", value: "yes" }]
        : undefined;
    },
  });
  const [q, why] = occurrences;
  expect(q?.answers.map(({ key }) => key)).toEqual(["1", "1'1", "1'2"]);
  expect(new Set(q?.children.map(({ key }) => key)).size).toBe(3);
  expect(why?.state).toBe("disabled");
});

it("gives an answer whose key is null its position", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "q",
        type: "string",
        item: [{ linkId: "child", type: "string" }],
      },
    ],
  });
  const [q] = previewOccurrences(items, {
    answers: ({ item }) =>
      item.data.linkId === "q" ?
        [{ type: "String", value: "Ada", key: null as unknown as string }]
      : undefined,
  });
  expect(q?.answers.map(({ key }) => key)).toEqual(["0"]);
  expect(q?.children[0]?.state).toBe("enabled");
});

it("keeps a later supplied key for its answer", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "q",
        type: "string",
        repeats: true,
        item: [{ linkId: "child", type: "string" }],
      },
      {
        linkId: "why",
        type: "string",
        enableWhen: [{ question: "child", operator: "=", answerString: "yes" }],
      },
    ],
  });
  const [q, why] = previewOccurrences(items, {
    recorded: true,
    answers: ({ item, key }) => {
      if (item.data.linkId === "q")
        return [
          { type: "String", value: "a" },
          { type: "String", value: "b", key: "0" },
        ];
      return item.data.linkId === "child" && key.includes("@answer:0/") ?
          [{ type: "String", value: "yes" }]
        : undefined;
    },
  });
  expect(q?.answers.map(({ key }) => key)).toEqual(["0'1", "0"]);
  expect(why?.state).toBe("enabled");
});

it("equals no quantity with a condition whose system is empty", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "q", type: "quantity" },
      {
        linkId: "after",
        type: "string",
        enableWhen: [
          {
            question: "q",
            operator: "=",
            answerQuantity: { value: 3, system: "" },
          },
        ],
      },
    ],
  });
  for (const recorded of [false, true])
    expect(
      previewOccurrences(items, {
        recorded,
        answers: ({ item }) =>
          item.data.linkId === "q" ?
            [{ type: "Quantity", value: { value: 3 } }]
          : undefined,
      })[1]?.state,
    ).toBe("disabled");
});

it("compares a stored code without a system with no unit text", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "q", type: "quantity" },
      {
        linkId: "after",
        type: "string",
        enableWhen: [
          {
            question: "q",
            operator: "=",
            answerQuantity: { value: 2, unit: "kg" },
          },
        ],
      },
    ],
  });
  const answers = [
    { type: "Quantity", value: { value: 2, code: "kg" } },
  ] as PreviewAnswer[];
  const stateWith = (recorded: boolean) =>
    previewOccurrences(items, {
      recorded,
      answers: ({ item }) => (item.data.linkId === "q" ? answers : undefined),
    })[1]?.state;
  expect([stateWith(false), stateWith(true)]).toEqual(["enabled", "disabled"]);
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
  expect(computeEnabled(items, initialAnswerMap(items, {})).size).toBe(0);
  expect([
    ...previewEnablement(items, initialAnswerMap(items, {})).values(),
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
  expect(computeEnabled(items, initialAnswerMap(items, {})).size).toBe(0);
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

it("decides a condition on a source with unknown enablement only where its answers make no difference", () => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "d", type: "date" },
      {
        linkId: "open",
        type: "string",
        // A year and a day have no order, so this stays unknown.
        enableWhen: [{ question: "d", operator: ">", answerDate: "2024" }],
      },
      {
        linkId: "a",
        type: "string",
        enableWhen: [{ question: "b", operator: "=", answerString: "x" }],
      },
      {
        linkId: "b",
        type: "string",
        enableWhen: [{ question: "a", operator: "=", answerString: "x" }],
      },
      {
        linkId: "expression",
        type: "string",
        extension: [
          {
            url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
            valueExpression: { language: "text/fhirpath", expression: "true" },
          },
        ],
      },
      ...["open", "a", "expression"].flatMap((question) => [
        {
          linkId: `${question}-equal`,
          type: "display" as const,
          enableWhen: [{ question, operator: "=" as const, answerString: "x" }],
        },
        {
          linkId: `${question}-different`,
          type: "display" as const,
          enableWhen: [
            { question, operator: "!=" as const, answerString: "x" },
          ],
        },
      ]),
    ],
  }).items;
  const x = [{ type: "String", value: "x" }];
  const states = previewEnablement(
    items,
    new Map([
      ["d", [{ type: "Date", value: "2024-05-01" }]],
      ["open", x],
      ["a", x],
      ["b", x],
      ["expression", x],
    ]),
  );
  expect(
    Object.fromEntries(
      items.map((item) => [item.data.linkId, states.get(item.uid)]),
    ),
  ).toEqual({
    d: "enabled",
    open: "notEvaluated",
    a: "notEvaluated",
    b: "notEvaluated",
    expression: "notEvaluated",
    // With its answer, `open = x` holds; without it, it does not, so the outcome is unknown.
    "open-equal": "notEvaluated",
    "open-different": "notEvaluated",
    // Grove's cycles may differ from Preview's, so a cyclic source stays open.
    "a-equal": "notEvaluated",
    "a-different": "notEvaluated",
    // Grove evaluates the expression, so its answers may count.
    "expression-equal": "notEvaluated",
    "expression-different": "notEvaluated",
  });
  // Answered with another text, the outcome is the same with and without the answer.
  const other = previewEnablement(
    items,
    new Map([
      ["d", [{ type: "Date", value: "2024-05-01" }]],
      ["open", [{ type: "String", value: "y" }]],
    ]),
  );
  const state = (linkId: string) =>
    other.get(
      defined(
        items.find((item) => item.data.linkId === linkId),
        linkId,
      ).uid,
    );
  expect(state("open-equal")).toBe("disabled");
  expect(state("open-different")).toBe("enabled");
});

it("compares a dateTime without a time with the other value's day", () => {
  const state = (bound: string, answer: string, operator = "=") =>
    conditionState(
      "dateTime",
      {
        operator: operator as QuestionnaireEnableWhen["operator"],
        answerDateTime: bound,
      },
      { type: "DateTime", value: answer },
    );
  expect(state("2024-05-01", "2024-05-01T10:00:00Z")).toBe("enabled");
  expect(state("2024-04-30", "2024-05-01T10:00:00Z", ">")).toBe("enabled");
  expect(state("2024-05-02", "2024-05-01T10:00:00Z")).toBe("disabled");
  // A year leaves the order of a day open.
  expect(state("2024", "2024-05-01T10:00:00Z")).toBe("notEvaluated");
  // An answer without a time compares with the day the condition states in its own offset.
  expect(state("2024-05-01T00:00:00Z", "2024-05-01")).toBe("enabled");
  // In UTC, the condition's day would be 2024-05-02.
  expect(state("2024-05-01T23:30:00-05:00", "2024-05-01")).toBe("enabled");
});

it("cannot evaluate a condition whose Quantity has a comparator", () => {
  expect(
    conditionState(
      "quantity",
      {
        operator: "=",
        answerQuantity: {
          value: 60,
          comparator: ">",
          system: UCUM_SYSTEM,
          code: "kg",
        },
      },
      {
        type: "Quantity",
        value: { value: 60, system: UCUM_SYSTEM, code: "kg" },
      },
    ),
  ).toBe("notEvaluated");
});

it("keeps a dependent unevaluated when Grove might decide its source differently", () => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "n", type: "integer" },
      { linkId: "d", type: "date" },
      {
        linkId: "open",
        type: "string",
        enableBehavior: "any",
        // Preview cannot compare an integer with a string, Grove may.
        enableWhen: [{ question: "n", operator: "=", answerString: "1" }],
      },
      {
        linkId: "unknown",
        type: "string",
        enableBehavior: "all",
        enableWhen: [
          { question: "n", operator: "=", answerString: "1" },
          { question: "d", operator: ">", answerDate: "2024" },
        ],
      },
      ...["open", "unknown"].map((question) => ({
        linkId: `${question}-equal`,
        type: "display" as const,
        enableWhen: [{ question, operator: "=" as const, answerString: "x" }],
      })),
    ],
  }).items;
  const x = [{ type: "String", value: "x" }];
  const states = previewEnablement(
    items,
    new Map([
      ["d", [{ type: "Date", value: "2024-05-01" }]],
      ["open", x],
      ["unknown", x],
    ]),
  );
  expect(
    Object.fromEntries(
      items.map((item) => [item.data.linkId, states.get(item.uid)]),
    ),
  ).toEqual({
    n: "enabled",
    d: "enabled",
    open: "notEvaluated",
    unknown: "notEvaluated",
    "open-equal": "notEvaluated",
    // An unknown date comparison under all leaves the source's enablement unknown.
    "unknown-equal": "notEvaluated",
  });
});

it("evaluates a chain of 5000 forward conditions", () => {
  const count = 5000;
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: Array.from({ length: count }, (_, i) => ({
      linkId: `q${i}`,
      type: "boolean" as const,
      ...(i < count - 1 && {
        enableWhen: [
          {
            question: `q${i + 1}`,
            operator: "exists" as const,
            answerBoolean: true,
          },
        ],
      }),
    })),
  }).items;
  // Each item is shown only once the next one is shown and answered.
  const answered = (skip?: number) =>
    previewEnablement(
      items,
      new Map(
        Array.from({ length: count }, (_, i) => i)
          .filter((i) => i !== skip)
          .map((i) => [`q${i}`, [{ type: "Boolean", value: true }]]),
      ),
    ).get(at(items, 0).uid);
  expect(answered()).toBe("enabled");
  expect(answered(count - 1)).toBe("disabled");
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
  // FHIR R4 requires an enableBehavior for several conditions, so noMode has no outcome.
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

const coded = [
  {
    url: UNIT_OPTION_URL,
    valueCoding: { system: "urn:units", code: "kg", display: "kg" },
  },
];
const uncoded = [{ url: UNIT_OPTION_URL, valueCoding: { code: "kg" } }];

// Grove records an answer in the unit of the option with its code, so the question's units
// decide whether the answer is coded.
it.each([
  [
    "leaves a comparison with an answer that has a comparator without an outcome",
    coded,
    { value: 80, comparator: ">", code: "kg" },
    ">",
    { value: 60, system: "urn:units", code: "kg" },
    "notEvaluated",
  ],
  [
    "cannot evaluate a bound with a comparator",
    coded,
    { value: 80, code: "kg" },
    "=",
    { value: 80, comparator: ">", system: "urn:units", code: "kg" },
    "notEvaluated",
  ],
  [
    "counts an observation without a magnitude as no answer",
    coded,
    { code: "kg" },
    ">",
    { value: 60, system: "urn:units", code: "kg" },
    "disabled",
  ],
  [
    "matches equal uncoded quantities with the same unit",
    uncoded,
    { value: 80, code: "kg" },
    "=",
    { value: 80, unit: "kg" },
    "enabled",
  ],
  [
    "keeps uncoded units distinct for inequality",
    uncoded,
    { value: 80, code: "kg" },
    "!=",
    { value: 80, unit: "lb" },
    "enabled",
  ],
  [
    "cannot evaluate a condition with a code but no system",
    uncoded,
    { value: 80, code: "kg" },
    "=",
    { value: 80, code: "kg" },
    "notEvaluated",
  ],
  [
    "does not treat a system without a code as an uncoded match",
    uncoded,
    { value: 80, code: "kg" },
    "=",
    { value: 80, unit: "kg", system: "urn:units" },
    "disabled",
  ],
  [
    "does not match a coded answer with an uncoded bound",
    coded,
    { value: 80, code: "kg" },
    "=",
    { value: 80, unit: "kg" },
    "disabled",
  ],
  [
    "counts an uncoded answer as different from a coded bound",
    uncoded,
    { value: 80, code: "kg" },
    "!=",
    { value: 80, unit: "kg", system: "urn:units", code: "kg" },
    "enabled",
  ],
  [
    "records an answer without a unit code in the question's only unit",
    coded,
    { value: 80, unit: "pounds" },
    "=",
    { value: 80, system: "urn:units", code: "kg" },
    "enabled",
  ],
] as const)(
  "Quantity Preview %s",
  (_label, extension, value, operator, bound, state) => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "q", type: "quantity", extension: [...extension] },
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
  },
);

it("evaluates no condition Quantity with a unit code but no system, and equals none with a system but no code", () => {
  const kg = { value: 80, system: UCUM_SYSTEM, code: "kg" };
  const state = (
    bound: Record<string, unknown>,
    operator: QuestionnaireEnableWhen["operator"],
    answers: PreviewAnswer[] = [{ type: "Quantity", value: kg }],
  ) => {
    const items = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "q",
          type: "quantity",
          extension: [
            {
              url: UNIT_OPTION_URL,
              valueCoding: { system: UCUM_SYSTEM, code: "kg" },
            },
            {
              url: UNIT_OPTION_URL,
              valueCoding: { system: "urn:local", code: "stone" },
            },
          ],
        },
        {
          linkId: "target",
          type: "display",
          enableWhen: [{ question: "q", operator, answerQuantity: bound }],
        },
      ],
    }).items;
    return previewEnablement(items, new Map([["q", answers]])).get(
      at(items, 1).uid,
    );
  };
  expect(state(kg, "=")).toBe("enabled");
  // A unit code without its system names no unit, so the condition cannot be evaluated,
  // also where the question offers the code and while it has no answer.
  expect(state({ value: 80, code: "kg" }, "=")).toBe("notEvaluated");
  expect(state({ value: 80, code: "kg" }, "!=")).toBe("notEvaluated");
  expect(state({ value: 60, code: "kg" }, ">", [])).toBe("notEvaluated");
  // A system without a code is not equal to a coded unit, and has no order.
  expect(state({ value: 80, system: UCUM_SYSTEM }, "=")).toBe("disabled");
  expect(state({ value: 60, system: UCUM_SYSTEM }, ">")).toBe("notEvaluated");
});

it("compares an answer to a question without units in the unit the answer states", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "q", type: "quantity" },
      {
        linkId: "target",
        type: "display",
        enableWhen: [
          {
            question: "q",
            operator: ">",
            answerQuantity: { value: 60, system: UCUM_SYSTEM, code: "kg" },
          },
        ],
      },
    ],
  });
  const state = (code: string) =>
    previewEnablement(
      items,
      new Map([
        [
          "q",
          [
            {
              type: "Quantity",
              value: { value: 80, system: UCUM_SYSTEM, code },
            },
          ],
        ],
      ]),
    ).get(at(items, 1).uid);
  expect(state("kg")).toBe("enabled");
  expect(state("[lb_av]")).toBe("notEvaluated");
});

it("decides an ordered condition without a coded unit only while its question has no answer", () => {
  const items = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "gate", type: "boolean" },
      {
        linkId: "q",
        type: "quantity",
        enableWhen: [{ question: "gate", operator: "=", answerBoolean: true }],
      },
      {
        linkId: "target",
        type: "display",
        enableWhen: [
          {
            question: "q",
            operator: ">",
            answerQuantity: { value: 60, unit: "kg" },
          },
        ],
      },
    ],
  }).items;
  const state = (answers: Map<string, PreviewAnswer[]>) =>
    previewEnablement(items, answers).get(at(items, 2).uid);
  const open: PreviewAnswer[] = [{ type: "Boolean", value: true }];
  const answer: PreviewAnswer[] = [
    { type: "Quantity", value: { value: 80, unit: "kg" } },
  ];
  expect(state(new Map([["gate", open]]))).toBe("disabled");
  expect(
    state(
      new Map([
        ["gate", [{ type: "Boolean", value: false }] as PreviewAnswer[]],
        ["q", answer],
      ]),
    ),
  ).toBe("disabled");
  expect(
    state(
      new Map([
        ["gate", open],
        ["q", answer],
      ]),
    ),
  ).toBe("notEvaluated");
});

it.each([
  // A leap second follows the second before it and precedes the next one.
  ["12:59:59.9", "<", "12:59:60", "enabled"],
  ["12:59:60", "<", "13:00:00", "enabled"],
  ["12:59:60", "=", "12:59:60", "enabled"],
  // A leap second with a fraction is not a valid time.
  ["12:59:60.0", "<", "13:00:00", "notEvaluated"],
  ["12:59:59", "<", "12:59:60.0", "notEvaluated"],
  // A fraction keeps its written precision, so trailing zeros make a narrower range.
  ["11:30:00.0", "<", "11:30:00", "notEvaluated"],
  ["11:30:00", "=", "11:30:00.0", "notEvaluated"],
  ["11:30:00.1", "!=", "11:30:00.10", "notEvaluated"],
  ["11:30:00.1", "<", "11:30:00.15", "notEvaluated"],
  ["11:30:00.19", "<", "11:30:00.2", "enabled"],
  ["11:30:00.0", "=", "11:30:00.0", "enabled"],
  // Fractions compare in full, also beyond nanoseconds.
  ["11:30:00.1234567891", "=", "11:30:00.1234567891", "enabled"],
  ["11:30:00.1234567891", "<", "11:30:00.1234567892", "enabled"],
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
  ["2026-06-30T11:30:00.0Z", "=", "2026-06-30T12:30:00.0+01:00", "enabled"],
  ["2026-06-30", "<", "2026-07-01T00:00:00Z", "enabled"],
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
  ["2024-02-29", "2024-02-29T00:00:00Z", "enabled"],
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

// Grove does not convert a Reference condition, so Preview leaves each one unevaluated.
it.each([
  [
    { reference: "Patient/example", display: "Different label" },
    "notEvaluated",
  ],
  [{ reference: "Patient/other" }, "notEvaluated"],
  [
    { identifier: { system: "urn:subjects", value: "example" } },
    "notEvaluated",
  ],
] as const)("leaves a Reference condition unevaluated %j", (bound, state) => {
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
});

describe("Grove parity", () => {
  it.each(parity.cases)("$name", ({ questionnaire, answers, expected }) => {
    // Grove refuses a condition that cannot be evaluated, so it has no state to compare.
    expect(
      validateQuestionnaire(questionnaire).filter(({ message }) =>
        message.includes("cannot be evaluated"),
      ),
    ).toEqual([]);
    const { items } = fromQuestionnaire(questionnaire as Questionnaire);
    const states = previewEnablement(
      items,
      new Map(Object.entries(answers as Record<string, PreviewAnswer[]>)),
      questionnaire as Questionnaire,
    );
    const byLinkId: Record<string, string | undefined> = {};
    walkItems(items, (item) => {
      byLinkId[item.data.linkId] = states.get(item.uid);
    });
    for (const [linkId, state] of Object.entries(expected))
      expect(byLinkId[linkId], linkId).toBe(state);
  });
});

it("compares decimals exactly with the digits of the questionnaire's JSON", () => {
  const source = `{"resourceType":"Questionnaire","status":"draft","item":[{"linkId":"w","type":"decimal"},{"linkId":"less","type":"display","enableWhen":[{"question":"w","operator":"<","answerDecimal":80.00000000000000001}]},{"linkId":"same","type":"display","enableWhen":[{"question":"w","operator":"=","answerDecimal":80.00000000000000001}]},{"linkId":"mass","type":"quantity","extension":[{"url":"${UNIT_OPTION_URL}","valueCoding":{"system":"${UCUM_SYSTEM}","code":"kg"}}]},{"linkId":"heavier","type":"display","enableWhen":[{"question":"mass","operator":">","answerQuantity":{"value":79.99999999999999999,"system":"${UCUM_SYSTEM}","code":"kg"}}]}]}`;
  const { items } = fromQuestionnaire(JSON.parse(source) as Questionnaire);
  const answers = new Map([
    ["w", [{ type: "Decimal", value: 80 }]],
    [
      "mass",
      [
        {
          type: "Quantity",
          value: { value: 80, system: UCUM_SYSTEM, code: "kg" },
        },
      ],
    ],
  ]);
  const states = (text?: string) => {
    const result = previewEnablement(items, answers, undefined, text);
    return items.slice(1).map((item) => result.get(item.uid));
  };
  expect(states(source)).toEqual(["enabled", "disabled", "enabled", "enabled"]);
  expect(computeEnabled(items, answers, undefined, source)).toEqual(
    new Set([0, 1, 3, 4].map((index) => items[index]?.uid)),
  );
  // Without the text, the conditions hold the nearest JavaScript numbers.
  expect(states()).toEqual(["disabled", "enabled", "enabled", "disabled"]);
  // Spellings of other numbers belong to another document, so they are ignored.
  expect(
    states(
      source
        .replaceAll("80.00000000000000001", "81")
        .replace("79.99999999999999999", "79"),
    ),
  ).toEqual(states());
});

it("finds cycles only through conditions with an outcome, as the guide does", () => {
  const { items } = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "a",
        type: "string",
        // A date condition on a boolean question has no outcome, so it closes no cycle.
        enableWhen: [
          { question: "b", operator: "=", answerDate: "2026-01-01" },
        ],
      },
      {
        linkId: "b",
        type: "boolean",
        enableWhen: [{ question: "a", operator: "!=", answerString: "x" }],
      },
    ],
  });
  const states = previewEnablement(
    items,
    new Map([["a", [{ type: "String", value: "y" }]]]),
  );
  expect(states.get(at(items, 0).uid)).toBe("notEvaluated");
  // `a != x` holds with the answer `y` and without any answer, so b is enabled.
  expect(states.get(at(items, 1).uid)).toBe("enabled");
});
