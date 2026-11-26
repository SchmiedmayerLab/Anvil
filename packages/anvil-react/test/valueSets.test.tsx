//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  addValueSet,
  canMoveOptionsToValueSet,
  createEditorStore,
  createRegistry,
  fromQuestionnaire,
  itemsReferencing,
  moveOptionsToValueSet,
  renameContainedReferences,
  serializeQuestionnaire,
  toQuestionnaire,
  unitChoices,
  validateQuestionnaire,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { produce } from "immer";
import { AnvilEditor, defaultPlugins, optionEntries } from "../src";
import { defined } from "../src/assert";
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
const baseItems = defined(base.item, "the base items");

const { validators } = createRegistry(defaultPlugins);
const problems = (q: Questionnaire) =>
  validateQuestionnaire(q, { validators })
    .filter((i) => i.severity !== "info")
    .map((i) => `${i.severity} ${i.code} ${i.path}`);

describe("contained value sets: validation", () => {
  it("accepts a value set that a question uses", () => {
    expect(problems(base)).toEqual([]);
  });

  it("reports value sets that break FHIR rules", () => {
    const q: Questionnaire = {
      ...base,
      contained: [
        frequency,
        {
          resourceType: "ValueSet",
          id: "unused",
          status: "active",
          compose: { include: [{ system: "s", concept: [{ code: "a" }] }] },
        },
        {
          resourceType: "ValueSet",
          id: "broken",
          compose: {
            include: [
              {
                concept: [{ display: "No code" }, { code: "x" }, { code: "x" }],
              },
            ],
          },
        },
        {
          resourceType: "ValueSet",
          id: "frequency",
          status: "active",
          compose: { include: [] },
        },
      ],
      item: [
        ...baseItems,
        { linkId: "b", type: "choice", text: "B", answerValueSet: "#broken" },
      ],
    };
    expect(problems(q)).toEqual(
      expect.arrayContaining([
        "error anvil.contained.duplicate-id Questionnaire.contained[0].id",
        "error dom-3 Questionnaire.contained[1]",
        "error anvil.valueSet.status Questionnaire.contained[2].status",
        "error vsd-1 Questionnaire.contained[2].compose.include[0].system",
        "error anvil.valueSet.code Questionnaire.contained[2].compose.include[0].concept[0].code",
        "warning anvil.valueSet.duplicate Questionnaire.contained[2].compose.include[0].concept[2]",
        "error anvil.valueSet.include Questionnaire.contained[3].compose",
      ]),
    );
  });

  it("reports references to value sets that do not exist, but not text that starts with #", () => {
    const q: Questionnaire = {
      ...base,
      item: [
        ...baseItems,
        {
          linkId: "x",
          type: "choice",
          prefix: "#1",
          text: "X",
          answerValueSet: "#missing",
        },
      ],
    };
    const issues = validateQuestionnaire(q).filter(
      (i) => i.code === "anvil.answerValueSet.unresolved",
    );
    expect(issues).toEqual([
      expect.objectContaining({
        path: "Questionnaire.item[2].answerValueSet",
        itemPath: [2],
        linkId: "x",
      }),
    ]);
    expect(problems(q).filter((p) => p.includes("prefix"))).toEqual([]);
  });

  it("checks condition answers against the value set", () => {
    const condition = (code: string): Questionnaire => ({
      ...base,
      item: [
        ...baseItems,
        {
          linkId: "more",
          type: "string",
          text: "More",
          enableWhen: [
            {
              question: "stress",
              operator: "=",
              answerCoding: { system: "http://example.org/frequency", code },
            },
          ],
        },
      ],
    });
    expect(problems(condition("often"))).toEqual([]);
    expect(problems(condition("daily"))).toEqual([
      "warning anvil.enableWhen.no-such-option Questionnaire.item[2].enableWhen[0].answerCoding",
    ]);
  });
});

describe("contained value sets: editing helpers", () => {
  it("renames references in answerValueSet and extensions", () => {
    const q: Questionnaire = {
      ...base,
      item: [
        ...baseItems,
        {
          linkId: "h",
          type: "quantity",
          text: "H",
          extension: [
            {
              url: `${SD}/questionnaire-unitValueSet`,
              valueCanonical: "#frequency",
            },
          ],
        },
      ],
    };
    const doc = fromQuestionnaire(q);
    expect(itemsReferencing(doc, "frequency")).toHaveLength(2);
    const renamed = produce(doc, (d) => {
      expect(renameContainedReferences(d, "frequency", "how-often")).toBe(2);
    });
    const out = toQuestionnaire(renamed);
    expect(at(out.item, 0).answerValueSet).toBe("#how-often");
    expect(at(at(out.item, 2).extension, 0).valueCanonical).toBe("#how-often");
  });

  it("adds value sets with unique ids and exports them in FHIR key order", () => {
    const doc = produce(fromQuestionnaire(base), (d) => {
      expect(addValueSet(d, "frequency")).toBe("frequency-2");
      defined(d.root.contained, "the contained resources").push({
        compose: {
          include: [{ concept: [{ display: "D", code: "c" }], system: "s" }],
        },
        status: "active",
        id: "z",
        resourceType: "ValueSet",
      });
    });
    const json = JSON.parse(
      serializeQuestionnaire(toQuestionnaire(doc)),
    ) as Questionnaire;
    const last = defined(json.contained?.at(-1), "the last contained resource");
    expect(Object.keys(last)).toEqual([
      "resourceType",
      "id",
      "status",
      "compose",
    ]);
    expect(JSON.stringify(last)).toBe(
      '{"resourceType":"ValueSet","id":"z","status":"active","compose":{"include":[{"system":"s","concept":[{"code":"c","display":"D"}]}]}}',
    );
  });

  it("lists value set codes as answer choices and unit choices", () => {
    const doc = fromQuestionnaire(base);
    expect(
      optionEntries(at(doc.items, 0).data, doc).map((entry) => entry.label),
    ).toEqual(["Never", "Often"]);
    expect(unitChoices(at(doc.items, 1).data).map((u) => u.code)).toEqual([
      "kg",
      "[lb_av]",
    ]);
    const viaValueSet = {
      linkId: "h",
      type: "quantity" as const,
      extension: [
        {
          url: `${SD}/questionnaire-unitValueSet`,
          valueCanonical: "#frequency",
        },
      ],
    };
    expect(unitChoices(viaValueSet, doc).map((u) => u.code)).toEqual([
      "never",
      "often",
    ]);
  });
});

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

  it("creates the value set, points the question at it and keeps conditions valid", () => {
    let moved;
    const doc = produce(fromQuestionnaire(source), (d) => {
      moved = moveOptionsToValueSet(d, at(d.items, 0).uid);
    });
    expect(moved).toMatchObject({ id: "sleep", options: 3 });
    const out = toQuestionnaire(doc);
    expect(at(out.item, 0)).toEqual({
      linkId: "sleep",
      type: "choice",
      text: "How did you sleep?",
      answerValueSet: "#sleep",
      initial: [
        {
          valueCoding: {
            system: "http://example.org/sleep",
            code: "poorly",
            display: "Poorly",
          },
        },
      ],
    });
    expect(out.contained).toEqual([
      {
        resourceType: "ValueSet",
        id: "sleep",
        title: "How did you sleep?",
        status: "active",
        compose: {
          include: [
            {
              system: "http://example.org/sleep",
              concept: [
                { code: "well", display: "Well" },
                { extension: [ordinal], code: "poorly", display: "Poorly" },
              ],
            },
            {
              system: "http://example.org/other",
              concept: [{ code: "na", display: "Not sure" }],
            },
          ],
        },
      },
    ]);
    expect(problems(out)).toEqual([]);
    expect(
      optionEntries(at(doc.items, 0).data, doc).map((entry) => entry.label),
    ).toEqual(["Well", "Poorly", "Not sure"]);
  });

  it("turns text options into codes on the way", () => {
    const q: Questionnaire = {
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
          text: "Shown for no",
          enableWhen: [{ question: "c", operator: "=", answerString: "No" }],
        },
      ],
    };
    const out = toQuestionnaire(
      produce(fromQuestionnaire(q), (d) => {
        moveOptionsToValueSet(d, at(d.items, 0).uid);
      }),
    );
    expect(at(out.contained, 0)).toMatchObject({
      id: "c",
      compose: {
        include: [
          {
            concept: [
              { code: "yes-please", display: "Yes please" },
              { code: "no", display: "No" },
            ],
          },
        ],
      },
    });
    expect(at(out.item, 1).enableWhen).toEqual([
      { question: "c", operator: "=", answerCoding: { code: "no" } },
    ]);
  });

  it("is only offered for choice questions with code or text options", () => {
    const doc = fromQuestionnaire(source);
    expect(canMoveOptionsToValueSet(at(doc.items, 0).data)).toBe(true);
    expect(
      canMoveOptionsToValueSet({
        linkId: "i",
        type: "choice",
        answerOption: [{ valueInteger: 1 }],
      }),
    ).toBe(false);
    expect(
      canMoveOptionsToValueSet({
        linkId: "i",
        type: "integer",
        answerOption: [{ valueInteger: 1 }],
      }),
    ).toBe(false);
    expect(
      canMoveOptionsToValueSet({
        linkId: "v",
        type: "choice",
        answerValueSet: "#x",
        answerOption: [{ valueString: "a" }],
      }),
    ).toBe(false);
    expect(canMoveOptionsToValueSet({ linkId: "e", type: "choice" })).toBe(
      false,
    );
  });

  it("works from the answer options field in one undo step", () => {
    const store = createEditorStore(source);
    act(() => store.select(at(store.getState().document.items, 0).uid));
    const { getByRole, getByLabelText, getByText } = render(
      <AnvilEditor store={store} />,
    );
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
    expect(getByText(/Moved 3 options into the value set #sleep/)).toBeTruthy();
    act(() => store.undo());
    expect(toQuestionnaire(store.getState().document)).toEqual(source);
  });
});

describe("units: validation", () => {
  it("flags units in the wrong place and initial values with unknown units", () => {
    const q: Questionnaire = {
      ...base,
      item: [
        at(baseItems, 0),
        {
          ...at(baseItems, 1),
          initial: [{ valueQuantity: { value: 70, system: UCUM, code: "g" } }],
        },
        {
          linkId: "n",
          type: "decimal",
          text: "N",
          extension: [
            {
              url: `${SD}/questionnaire-unitOption`,
              valueCoding: { code: "kg" },
            },
          ],
        },
        {
          linkId: "both",
          type: "quantity",
          text: "Both",
          extension: [
            { url: `${SD}/questionnaire-unitOption`, valueCoding: {} },
            {
              url: `${SD}/questionnaire-unitValueSet`,
              valueCanonical: "#frequency",
            },
          ],
        },
      ],
    };
    expect(problems(q)).toEqual([
      "warning std.unit.initial Questionnaire.item[1].initial[0]",
      "warning std.unit.type Questionnaire.item[2].extension[0]",
      "warning std.unit.both Questionnaire.item[3].extension[1]",
      "warning std.unitOption.code Questionnaire.item[3].extension[0]",
    ]);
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
        valueCoding: { system: UCUM, code: "[lb_av]", display: "lb" },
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
