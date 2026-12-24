//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { produce } from "immer";
import {
  codeFromText,
  convertStringOptionsToCodes,
  fromQuestionnaire,
  hasStringOptions,
  toQuestionnaire,
  validateQuestionnaire,
  type Questionnaire,
} from "../src";
import { at } from "./helpers";

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  item: [
    {
      linkId: "symptoms",
      text: "Which of these did you notice?",
      type: "open-choice",
      repeats: true,
      answerOption: [
        { valueString: "Headache", initialSelected: true },
        {
          valueCoding: {
            system: "http://example.org/symptom",
            code: "headache",
            display: "Headache (old)",
          },
        },
        { valueString: "Trouble  concentrating!" },
        { valueString: "Café" },
        { valueString: "???" },
      ],
    },
    {
      linkId: "group",
      type: "group",
      text: "Follow-up",
      item: [
        {
          linkId: "about-headache",
          type: "string",
          text: "Tell us more",
          enableWhen: [
            { question: "symptoms", operator: "=", answerString: "Headache" },
          ],
        },
        // Free text an open-choice answer can contain: not an option, so it stays a string.
        {
          linkId: "about-other",
          type: "string",
          text: "Other",
          enableWhen: [
            { question: "symptoms", operator: "=", answerString: "Dizziness" },
          ],
        },
      ],
    },
    {
      linkId: "name",
      type: "string",
      text: "Name",
      answerOption: [{ valueString: "Ann" }],
    },
  ],
};

describe("codeFromText", () => {
  it("makes lowercase, dash-separated codes", () => {
    expect(codeFromText("Trouble concentrating")).toBe("trouble-concentrating");
    expect(codeFromText("  Über 50% — maybe  ")).toBe("uber-50-maybe");
    expect(codeFromText("Café")).toBe("cafe");
    expect(codeFromText("???")).toBe("");
    expect(codeFromText("x".repeat(70) + " y")).toHaveLength(64);
  });
});

describe("convertStringOptionsToCodes", () => {
  it("only applies to choice questions with text options", () => {
    const doc = fromQuestionnaire(q);
    expect(hasStringOptions(at(doc.items, 0).data)).toBe(true);
    // A string question's options must stay strings: Coding is not a valid string answer.
    expect(hasStringOptions(at(doc.items, 2).data)).toBe(false);
    const after = produce(doc, (d) => {
      convertStringOptionsToCodes(d, at(d.items, 2).uid);
    });
    expect(after).toBe(doc);
  });

  it("turns text options into codes and rewrites the conditions that used them", () => {
    let result;
    const doc = produce(fromQuestionnaire(q), (d) => {
      result = convertStringOptionsToCodes(d, at(d.items, 0).uid);
    });
    expect(result).toEqual({ options: 4, initial: 0, conditions: 1 });

    const out = toQuestionnaire(doc);
    const system = "http://example.org/symptom";
    expect(at(out.item, 0).answerOption).toEqual([
      // "headache" is taken by the existing option, so the converted one gets a suffix.
      {
        valueCoding: { system, code: "headache-2", display: "Headache" },
        initialSelected: true,
      },
      { valueCoding: { system, code: "headache", display: "Headache (old)" } },
      {
        valueCoding: {
          system,
          code: "trouble-concentrating",
          display: "Trouble  concentrating!",
        },
      },
      { valueCoding: { system, code: "cafe", display: "Café" } },
      { valueCoding: { system, code: "option-5", display: "???" } },
    ]);
    const questions = at(out.item, 1).item;
    expect(at(questions, 0).enableWhen).toEqual([
      {
        question: "symptoms",
        operator: "=",
        answerCoding: { system, code: "headache-2" },
      },
    ]);
    expect(at(questions, 1).enableWhen).toEqual([
      { question: "symptoms", operator: "=", answerString: "Dizziness" },
    ]);
    expect(hasStringOptions(at(doc.items, 0).data)).toBe(false);
  });

  it("converts matching initial values and leaves no new validation problems", () => {
    const source: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          text: "Pick",
          answerOption: [{ valueString: "Yes please" }, { valueString: "No" }],
        },
        {
          linkId: "d",
          type: "display",
          text: "Shown for yes",
          enableWhen: [{ question: "c", operator: "!=", answerString: "No" }],
        },
      ],
    };
    const before = validateQuestionnaire(source).filter(
      (i) => i.severity !== "info",
    );
    const doc = produce(fromQuestionnaire(source), (d) => {
      // initial + answerOption together is invalid FHIR, but imports can contain it.
      at(d.items, 0).data.initial = [
        { valueString: "No" },
        { valueString: "Maybe" },
      ];
      expect(convertStringOptionsToCodes(d, at(d.items, 0).uid)).toEqual({
        options: 2,
        initial: 1,
        conditions: 1,
      });
    });
    const out = toQuestionnaire(doc);
    expect(at(out.item, 0).initial).toEqual([
      { valueCoding: { code: "no", display: "No" } },
      { valueString: "Maybe" },
    ]);
    delete at(out.item, 0).initial;
    // The string conditions had no outcome on a choice question; as codes they have one.
    expect(
      validateQuestionnaire(out).filter((i) => i.severity !== "info"),
    ).toEqual(before.filter((i) => i.code !== "anvil.enableWhen.answer-type"));
    expect(before.map((i) => i.code)).toContain("anvil.enableWhen.answer-type");
  });
});

describe("convert to codes with a duplicate linkId", () => {
  it("leaves conditions alone, since they may mean the other item", () => {
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "dup",
          type: "choice",
          answerOption: [{ valueString: "Yes" }],
        },
        { linkId: "dup", type: "string" },
        {
          linkId: "w",
          type: "display",
          enableWhen: [{ question: "dup", operator: "=", answerString: "Yes" }],
        },
      ],
    };
    let result;
    const out = toQuestionnaire(
      produce(fromQuestionnaire(q), (d) => {
        result = convertStringOptionsToCodes(d, at(d.items, 0).uid);
      }),
    );
    expect(result).toMatchObject({ options: 1, conditions: 0 });
    expect(at(out.item, 2).enableWhen).toEqual([
      { question: "dup", operator: "=", answerString: "Yes" },
    ]);
  });
});
