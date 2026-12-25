//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  createRegistry,
  toQuestionnaire,
  validateQuestionnaire,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
  screen,
} from "@testing-library/react";
import {
  AnvilEditor,
  defaultPlugins,
  definePlugin,
  ValueSetEditor,
} from "../src";
import { at } from "./helpers";

afterEach(cleanup);

const SD = "http://hl7.org/fhir/StructureDefinition";
const UCUM = "http://unitsofmeasure.org";
const frequency = {
  resourceType: "ValueSet",
  id: "frequency",
  status: "active",
  compose: {
    include: [
      {
        system: "http://example.org/frequency",
        concept: [
          { code: "never", display: "Never" },
          { code: "often", display: "Often" },
        ],
      },
    ],
  },
};

const base: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  contained: [frequency],
  item: [
    {
      linkId: "stress",
      type: "choice",
      text: "Stressed?",
      answerValueSet: "#frequency",
    },
    {
      linkId: "weight",
      type: "quantity",
      text: "Weight",
      extension: [
        {
          url: `${SD}/questionnaire-unitOption`,
          valueCoding: { system: UCUM, code: "kg", display: "kg" },
        },
        {
          url: `${SD}/questionnaire-unitOption`,
          valueCoding: { system: UCUM, code: "[lb_av]", display: "lb" },
        },
      ],
    },
  ],
};
const { validators } = createRegistry(defaultPlugins);
const problems = (q: Questionnaire) =>
  validateQuestionnaire(q, { validators })
    .filter((i) => i.severity !== "info")
    .map((i) => `${i.severity} ${i.code} ${i.path}`);

describe("moving answer options into a shared value set", () => {
  const ordinal = { url: `${SD}/ordinalValue`, valueDecimal: 2 };
  const source: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "sleep",
        type: "choice",
        text: "How did you sleep?",
        answerOption: [
          {
            valueCoding: {
              system: "http://example.org/sleep",
              code: "well",
              display: "Well",
            },
          },
          {
            valueCoding: {
              system: "http://example.org/sleep",
              code: "poorly",
              display: "Poorly",
            },
            initialSelected: true,
            extension: [ordinal],
          },
          {
            valueCoding: {
              system: "http://example.org/other",
              code: "na",
              display: "Not sure",
            },
          },
        ],
      },
      {
        linkId: "why",
        type: "string",
        text: "Why?",
        enableWhen: [
          {
            question: "sleep",
            operator: "=",
            answerCoding: {
              system: "http://example.org/sleep",
              code: "poorly",
            },
          },
        ],
      },
    ],
  };

  it("works from the answer options field in one undo step", async () => {
    const store = createEditorStore(source);
    act(() => store.select(at(store.getState().document.items, 0).uid));
    const { getByRole, getByLabelText } = render(<AnvilEditor store={store} />);
    fireEvent.click(getByRole("button", { name: "Move to shared value set" }));
    expect(
      at(toQuestionnaire(store.getState().document).item, 0).answerValueSet,
    ).toBe("#sleep");
    expect(getByLabelText("Answer value set")).toHaveProperty(
      "value",
      "#sleep",
    );
    expect(
      within(getByRole("region", { name: "Value set sleep" }))
        .getAllByLabelText(/^Code \d$/)
        .map((i) => (i as HTMLInputElement).value),
    ).toEqual(["well", "poorly", "na"]);
    expect(
      await screen.findByText(/Moved 3 options into the value set #sleep/),
    ).toBeTruthy();
    act(() => store.undo());
    expect(toQuestionnaire(store.getState().document)).toEqual(source);
  });
});

describe("editor UI", () => {
  it("creates a value set for a question and edits it in place", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "mood", type: "choice", text: "Mood" }],
    });
    act(() => store.select(at(store.getState().document.items, 0).uid));
    const { getByLabelText, getByRole } = render(<AnvilEditor store={store} />);

    fireEvent.change(getByLabelText("Answer value set"), {
      target: { value: "__new" },
    });
    let out = toQuestionnaire(store.getState().document);
    expect(at(out.item, 0).answerValueSet).toBe("#mood");
    expect(out.contained).toEqual([
      {
        resourceType: "ValueSet",
        id: "mood",
        status: "active",
        compose: { include: [{ system: "", concept: [] }] },
      },
    ]);

    const editor = within(getByRole("region", { name: "Value set mood" }));
    fireEvent.change(editor.getByLabelText("System of code list 1"), {
      target: { value: "http://example.org/mood" },
    });
    fireEvent.click(editor.getByRole("button", { name: "Add code" }));
    fireEvent.change(editor.getByLabelText("Code 1"), {
      target: { value: "good" },
    });
    fireEvent.change(editor.getByLabelText("Code 1 display"), {
      target: { value: "Good" },
    });

    const id = editor.getByLabelText("Value set id");
    fireEvent.change(id, { target: { value: "moods" } });
    fireEvent.blur(id);
    out = toQuestionnaire(store.getState().document);
    expect(at(out.item, 0).answerValueSet).toBe("#moods");
    expect(at(out.contained, 0)).toMatchObject({
      id: "moods",
      compose: {
        include: [
          {
            system: "http://example.org/mood",
            concept: [{ code: "good", display: "Good" }],
          },
        ],
      },
    });
    expect(problems(out)).toEqual([]);
  });

  it("ignores an index that is not a number, such as a prototype property", () => {
    const keys = ["__proto__", "constructor", "prototype", "0"];
    const Editors = () => (
      <>
        <ValueSetEditor index={0} />
        {keys.map((key) => (
          <ValueSetEditor key={key} index={key as unknown as number} />
        ))}
      </>
    );
    const plugin = definePlugin({
      id: "host",
      sections: [{ id: "host", label: "Host", target: "questionnaire" }],
      questionnaireFields: [
        { id: "host.valueSets", section: "host", component: Editors },
      ],
    });
    const store = createEditorStore(base);
    const { getAllByRole } = render(
      <AnvilEditor store={store} plugins={[...defaultPlugins, plugin]} />,
    );

    // One editor from the core value set field and one for index 0; none for the keys.
    const editors = getAllByRole("region", { name: /^Value set / });
    expect(editors.map((region) => region.getAttribute("aria-label"))).toEqual([
      "Value set frequency",
      "Value set frequency",
    ]);
    const id = within(at(editors, 1)).getByLabelText("Value set id");
    fireEvent.change(id, { target: { value: "often" } });
    fireEvent.blur(id);
    expect(at(toQuestionnaire(store.getState().document).contained, 0)).toEqual(
      { ...frequency, id: "often" },
    );
    expect(Object.hasOwn(Array.prototype, "id")).toBe(false);
    expect(Object.hasOwn(Object.prototype, "id")).toBe(false);
  });

  it("adds units with UCUM defaults", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "w", type: "quantity", text: "Weight" }],
    });
    act(() => store.select(at(store.getState().document.items, 0).uid));
    const { getByRole, getByLabelText } = render(<AnvilEditor store={store} />);

    fireEvent.click(getByRole("button", { name: "Add unit" }));
    fireEvent.change(getByLabelText("Unit 1 code"), {
      target: { value: "[lb_av]" },
    });
    expect(
      at(toQuestionnaire(store.getState().document).item, 0).extension,
    ).toEqual([
      {
        url: `${SD}/questionnaire-unitOption`,
        valueCoding: { system: UCUM, code: "[lb_av]", display: "[lb_av]" },
      },
    ]);
  });

  it("shows value set answers and unit pickers in the preview", () => {
    const store = createEditorStore(base);
    const { getAllByRole, getByRole } = render(<AnvilEditor store={store} />);
    fireEvent.click(getByRole("button", { name: "Preview" }));
    expect(
      getAllByRole("radio").map((r) => r.closest("label")?.textContent),
    ).toEqual(["Never", "Often"]);
    const unit = getByRole("combobox", { name: "Unit" });
    expect(
      within(unit)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["kg", "lb"]);
  });
});
