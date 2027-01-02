//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  toQuestionnaire,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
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

describe("Convert to codes button", () => {
  it("converts in one undo step and disappears afterwards", async () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 0).uid;
    act(() => store.select(uid));
    const { getByRole, queryByRole } = render(<AnvilEditor store={store} />);

    fireEvent.click(getByRole("button", { name: "Convert to codes" }));
    expect(
      at(at(toQuestionnaire(store.getState().document).item, 0).answerOption, 0)
        .valueCoding?.code,
    ).toBe("headache-2");
    expect(
      await screen.findByText(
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
