//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  validateQuestionnaire,
  type Questionnaire,
  type QuestionnaireItem,
  type ValidationIssue,
} from "../src";
import sample from "./fixtures/sample.json";

const base = sample as unknown as Questionnaire;

const withItems = (...item: unknown[]): unknown => ({
  resourceType: "Questionnaire",
  status: "draft",
  item,
});

const codes = (issues: ValidationIssue[], severity?: string): string[] =>
  issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);

describe("validateQuestionnaire", () => {
  it("accepts the sample without errors or warnings", () => {
    const issues = validateQuestionnaire(base);
    expect(issues.filter((i) => i.severity !== "info")).toEqual([]);
  });

  it("rejects non-Questionnaires", () => {
    expect(codes(validateQuestionnaire({ resourceType: "Patient" }))).toEqual([
      "anvil.resource-type",
    ]);
    expect(codes(validateQuestionnaire("nope"))).toEqual([
      "anvil.not-a-resource",
    ]);
    expect(
      codes(validateQuestionnaire({ resourceType: { toString: null } })),
    ).toEqual(["anvil.resource-type"]);
  });

  it("reports JSON that nests too deeply", () => {
    const nested = JSON.parse(
      `${'{"item":['.repeat(3000)}${"]}".repeat(3000)}`,
    ) as object;
    expect(
      codes(
        validateQuestionnaire({ resourceType: "Questionnaire", ...nested }),
      ),
    ).toEqual(["anvil.nesting"]);
    expect(codes(validateQuestionnaire({ resourceType: nested }))).toEqual([
      "anvil.nesting",
    ]);
  });

  it("requires the value of a linkId and of a condition's question", () => {
    const element = { id: "x" };
    const issues = validateQuestionnaire(
      withItems(
        { _linkId: element, type: "string", text: "Name" },
        {
          linkId: "t",
          type: "string",
          text: "Details",
          enableWhen: [
            { _question: element, operator: "=", answerString: "yes" },
          ],
        },
      ),
    );
    expect(
      issues.flatMap(({ severity, code, path }) =>
        severity === "error" ? [`${code} ${path}`] : [],
      ),
    ).toEqual([
      "anvil.structure.required Questionnaire.item[0].linkId",
      "anvil.structure.required Questionnaire.item[1].enableWhen[0].question",
    ]);
  });

  it("checks structure: required elements, types, codes, unknown elements", () => {
    const issues = validateQuestionnaire({
      resourceType: "Questionnaire",
      date: "17.11.2026",
      experimental: "yes",
      bogus: 1,
      item: [{ type: "strin", text: "x", required: "true" }],
    });
    const byPath = Object.fromEntries(issues.map((i) => [i.path, i.code]));
    expect(byPath["Questionnaire.status"]).toBe("anvil.structure.required");
    expect(byPath["Questionnaire.date"]).toBe("anvil.structure.value");
    expect(byPath["Questionnaire.experimental"]).toBe("anvil.structure.value");
    expect(byPath["Questionnaire.bogus"]).toBe(
      "anvil.structure.unknown-element",
    );
    expect(byPath["Questionnaire.item[0].linkId"]).toBe(
      "anvil.structure.required",
    );
    expect(byPath["Questionnaire.item[0].type"]).toBe("anvil.structure.value");
    expect(byPath["Questionnaire.item[0].required"]).toBe(
      "anvil.structure.value",
    );
    expect(
      issues.find((i) => i.path === "Questionnaire.item[0].type")?.itemPath,
    ).toEqual([0]);
  });

  it("checks value[x] choices and extensions", () => {
    const issues = validateQuestionnaire(
      withItems({
        linkId: "a",
        text: "A",
        type: "choice",
        extension: [
          { url: "x" },
          {
            url: "y",
            valueString: "a",
            extension: [{ url: "z", valueBoolean: true }],
          },
        ],
        answerOption: [
          { valueBoolean: true },
          { valueString: "a", valueInteger: 1 },
          {},
        ],
      }),
    );
    expect(codes(issues)).toEqual(
      expect.arrayContaining([
        "ext-1",
        "anvil.structure.choice-type",
        "anvil.structure.cardinality",
        "anvil.structure.required",
      ]),
    );
  });

  it.each<[string, Partial<QuestionnaireItem> & Record<string, unknown>]>([
    ["que-1", { type: "group" }],
    [
      "que-1",
      {
        type: "display",
        text: "x",
        item: [{ linkId: "c", type: "string", text: "c" }],
      },
    ],
    ["que-3", { type: "display", text: "x", code: [{ code: "x" }] }],
    [
      "que-4",
      {
        type: "choice",
        answerValueSet: "http://vs",
        answerOption: [{ valueString: "a" }],
      },
    ],
    ["que-5", { type: "boolean", answerOption: [{ valueString: "a" }] }],
    ["que-6", { type: "display", text: "x", required: true }],
    [
      "que-8",
      {
        type: "group",
        item: [{ linkId: "c", type: "string", text: "c" }],
        initial: [{ valueString: "a" }],
      },
    ],
    ["que-9", { type: "display", text: "x", readOnly: true }],
    ["que-10", { type: "date", maxLength: 3 }],
    [
      "que-11",
      {
        type: "string",
        answerOption: [{ valueString: "a" }],
        initial: [{ valueString: "a" }],
      },
    ],
    [
      "que-13",
      { type: "string", initial: [{ valueString: "a" }, { valueString: "b" }] },
    ],
    [
      "anvil.initial.type",
      { type: "boolean", initial: [{ valueString: "yes" }] },
    ],
    [
      "anvil.answerOption.type",
      { type: "integer", answerOption: [{ valueString: "one" }] },
    ],
    ["anvil.choice.no-options", { type: "choice" }],
    ["anvil.item.no-text", { type: "string", text: undefined }],
  ])("flags %s", (code, item) => {
    const issues = validateQuestionnaire(
      withItems({ linkId: "a", text: "A", ...item }),
    );
    expect(codes(issues)).toContain(code);
    expect(issues.find((i) => i.code === code)?.itemPath).toEqual([0]);
  });

  it("flags duplicate linkIds on every duplicate", () => {
    const issues = validateQuestionnaire(
      withItems(
        { linkId: "a", text: "A", type: "string" },
        { linkId: "a", text: "B", type: "string" },
      ),
    );
    expect(
      issues.filter((i) => i.code === "que-2").map((i) => i.itemPath),
    ).toEqual([[0], [1]]);
  });

  it("checks enableWhen conditions", () => {
    const issues = validateQuestionnaire(
      withItems(
        { linkId: "b", text: "B", type: "boolean" },
        {
          linkId: "c",
          text: "C",
          type: "choice",
          answerOption: [{ valueCoding: { code: "x" } }],
        },
        {
          linkId: "g",
          text: "G",
          type: "group",
          item: [{ linkId: "g1", text: "G1", type: "string" }],
        },
        {
          linkId: "q",
          text: "Q",
          type: "string",
          enableWhen: [
            { question: "missing", operator: "=", answerBoolean: true },
            { question: "b", operator: "exists", answerString: "x" },
            { question: "b", operator: "=", answerInteger: 1 },
            { question: "b", operator: ">", answerBoolean: true },
            { question: "c", operator: "=", answerCoding: { code: "y" } },
            { question: "g", operator: "exists", answerBoolean: true },
          ],
        },
      ),
    );
    expect(codes(issues)).toEqual(
      expect.arrayContaining([
        "que-12",
        "que-7",
        "anvil.enableWhen.unknown-question",
        "anvil.enableWhen.answer-type",
        "anvil.enableWhen.answer-unordered",
        "anvil.enableWhen.no-such-option",
        "anvil.enableWhen.not-a-question",
      ]),
    );
  });

  it("warns about names that are not identifiers (que-0)", () => {
    expect(
      codes(validateQuestionnaire({ ...base, name: "sample intake" })),
    ).toContain("que-0");
  });

  it("runs extra validators and contains their crashes", () => {
    const issues = validateQuestionnaire(base, {
      validators: [
        {
          source: "test-plugin",
          validate: (ctx) =>
            ctx.items
              .filter((v) => v.item.type === "display")
              .map((v) => ({
                severity: "info" as const,
                code: "test.display",
                message: "display",
                path: v.path,
              })),
        },
        {
          source: "broken-plugin",
          validate: () => {
            throw new Error("boom");
          },
        },
      ],
    });
    expect(issues.find((i) => i.code === "test.display")?.source).toBe(
      "test-plugin",
    );
    expect(
      issues.find((i) => i.code === "anvil.validator-crashed")?.message,
    ).toMatch(/boom/);
  });
});
