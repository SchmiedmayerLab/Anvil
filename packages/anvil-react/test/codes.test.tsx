//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  codeFromText,
  convertStringOptionsToCodes,
  createEditorStore,
  fromQuestionnaire,
  hasStringOptions,
  toQuestionnaire,
  validateQuestionnaire,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { produce } from "immer";
import { AnvilEditor } from "../src";
import { at } from "./helpers";

afterEach(cleanup);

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
    expect(
      validateQuestionnaire(out).filter((i) => i.severity !== "info"),
    ).toEqual(before);
  });
});

describe("Convert to codes button", () => {
  it("converts in one undo step and disappears afterwards", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 0).uid;
    act(() => store.select(uid));
    const { getByRole, queryByRole, getByText } = render(
      <AnvilEditor store={store} />,
    );

    fireEvent.click(getByRole("button", { name: "Convert to codes" }));
    expect(
      at(at(toQuestionnaire(store.getState().document).item, 0).answerOption, 0)
        .valueCoding?.code,
    ).toBe("headache-2");
    expect(
      getByText(
        "Converted 4 options to codes, and updated 1 condition that used them",
      ),
    ).toBeTruthy();
    expect(queryByRole("button", { name: "Convert to codes" })).toBeNull();
    expect(getByRole("textbox", { name: "Option 1 code" })).toHaveProperty(
      "value",
      "headache-2",
    );
    // New options follow the converted ones.
    expect(
      getByRole("combobox", { name: "Type of new options" }),
    ).toHaveProperty("value", "Coding");
    fireEvent.click(getByRole("button", { name: "Add option" }));
    expect(
      at(at(toQuestionnaire(store.getState().document).item, 0).answerOption, 5)
        .valueCoding,
    ).toBeDefined();
    act(() => store.undo());

    act(() => store.undo());
    expect(toQuestionnaire(store.getState().document)).toEqual(q);
  });
});
