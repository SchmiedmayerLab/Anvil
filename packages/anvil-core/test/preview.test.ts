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
  type PreviewAnswer,
  type Questionnaire,
  type QuestionnaireEnableWhen,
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
    ).toBe(false);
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
    ).toBe(false);
  });

  it("orders numbers, quantities and text, and treats unrelated values as unequal", () => {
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

    const quantity = { type: "Quantity", value: { value: 70, code: "kg" } };
    expect(holds(quantity, ">", { answerQuantity: { value: 60 } })).toBe(true);
    expect(holds(quantity, "<=", { answerQuantity: { value: 60 } })).toBe(
      false,
    );
    expect(holds(quantity, ">", { answerQuantity: {} })).toBe(false);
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
    // A condition without an answer value only works with "exists".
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
