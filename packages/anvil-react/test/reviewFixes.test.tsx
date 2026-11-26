//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  convertStringOptionsToCodes,
  createEditorStore,
  createRegistry,
  focusOfChange,
  fromQuestionnaire,
  moveOptionsToValueSet,
  renameContainedReferences,
  renameLinkIdReferences,
  toQuestionnaire,
  validateQuestionnaire,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import { produce } from "immer";
import { AnvilEditor, defaultPlugins } from "../src";
import { defined } from "../src/assert";
import { at } from "./helpers";

afterEach(cleanup);

const { validators } = createRegistry(defaultPlugins);
const problems = (q: Questionnaire) =>
  validateQuestionnaire(q, { validators })
    .filter((i) => i.severity !== "info")
    .map((i) => `${i.code} ${i.path}`);

describe("references between contained resources", () => {
  const q: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "yesno",
        status: "active",
        compose: {
          include: [{ system: "s", concept: [{ code: "y" }, { code: "n" }] }],
        },
      },
      {
        resourceType: "ValueSet",
        id: "yesno-unknown",
        status: "active",
        compose: {
          include: [
            { valueSet: ["#yesno"] },
            { system: "s", concept: [{ code: "u" }] },
          ],
        },
      },
    ],
    item: [
      {
        linkId: "q",
        type: "choice",
        text: "Q",
        answerValueSet: "#yesno-unknown",
      },
    ],
  };

  it("counts a value set that only another value set includes as used", () => {
    expect(problems(q)).toEqual([]);
  });

  it("does not count a resource referring to itself, and reports includes that resolve to nothing", () => {
    const self: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      contained: [
        {
          resourceType: "ValueSet",
          id: "loop",
          status: "active",
          compose: { include: [{ valueSet: ["#loop", "#nope"] }] },
        },
      ],
      item: [{ linkId: "q", type: "string", text: "Q" }],
    };
    expect(problems(self)).toEqual(
      expect.arrayContaining([
        "dom-3 Questionnaire.contained[0]",
        "anvil.reference.unresolved Questionnaire.contained[0].compose.include[0].valueSet[1]",
      ]),
    );
  });

  it("renames references inside other contained resources too", () => {
    const doc = produce(fromQuestionnaire(q), (d) => {
      (at(d.root.contained, 0) as unknown as { id: string }).id = "yn";
      renameContainedReferences(d, "yesno", "yn");
    });
    expect(at(toQuestionnaire(doc).contained, 1)).toMatchObject({
      compose: { include: [{ valueSet: ["#yn"] }, {}] },
    });
  });
});

describe("keeping option data", () => {
  it("moves ids, modifier extensions and every extension into the value set", () => {
    const ordinal = {
      url: "http://hl7.org/fhir/StructureDefinition/ordinalValue",
      valueDecimal: 1,
    };
    const xhtml = {
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/rendering-xhtml",
          valueString: "<b>A</b>",
        },
      ],
    };
    const mod = { url: "http://example.org/mod", valueBoolean: true };
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          answerOption: [
            {
              id: "opt-a",
              modifierExtension: [mod],
              valueCoding: {
                system: "s",
                code: "a",
                display: "A",
                _display: xhtml,
                extension: [ordinal],
                userSelected: true,
              },
            },
          ],
        },
      ],
    };
    const out = toQuestionnaire(
      produce(fromQuestionnaire(q), (d) => {
        moveOptionsToValueSet(d, at(d.items, 0).uid);
      }),
    );
    expect(at(out.contained, 0)).toMatchObject({
      compose: {
        include: [
          {
            system: "s",
            concept: [
              {
                id: "opt-a",
                extension: [ordinal],
                modifierExtension: [mod],
                code: "a",
                display: "A",
                _display: xhtml,
              },
            ],
          },
        ],
      },
    });
  });

  it("keeps extensions on text options when converting them to codes", () => {
    const xhtml = {
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/rendering-xhtml",
          valueString: "<i>Yes</i>",
        },
      ],
    };
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "c",
          type: "choice",
          answerOption: [{ valueString: "Yes", _valueString: xhtml }],
        },
      ],
    };
    const out = toQuestionnaire(
      produce(fromQuestionnaire(q), (d) => {
        convertStringOptionsToCodes(d, at(d.items, 0).uid);
      }),
    );
    expect(at(out.item, 0).answerOption).toEqual([
      { valueCoding: { code: "yes", display: "Yes", _display: xhtml } },
    ]);
  });
});

describe("value set ids", () => {
  const q: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "a",
        status: "active",
        compose: { include: [{ system: "s", concept: [{ code: "x" }] }] },
      },
      {
        resourceType: "ValueSet",
        id: "b",
        status: "active",
        compose: { include: [{ system: "s", concept: [{ code: "y" }] }] },
      },
    ],
    item: [
      { linkId: "q1", type: "choice", answerValueSet: "#a" },
      { linkId: "q2", type: "choice", answerValueSet: "#b" },
    ],
  };

  it("refuses an empty id or one another resource has, and says why", () => {
    const store = createEditorStore(q);
    const { getByRole, getByText } = render(<AnvilEditor store={store} />);
    const id = within(
      getByRole("region", { name: "Value set a" }),
    ).getByLabelText<HTMLInputElement>("Value set id");

    fireEvent.change(id, { target: { value: "" } });
    fireEvent.blur(id);
    expect(id.value).toBe("a");
    expect(
      getByText("A value set needs an id; questions refer to it by its id."),
    ).toBeTruthy();

    fireEvent.change(id, { target: { value: "b" } });
    fireEvent.blur(id);
    expect(id.value).toBe("a");
    expect(
      getByText("Another contained resource already has the id “b”."),
    ).toBeTruthy();
    expect(
      defined(toQuestionnaire(store.getState().document).item, "the items").map(
        (i) => i.answerValueSet,
      ),
    ).toEqual(["#a", "#b"]);
  });
});

describe("undo focus after a rename", () => {
  it("points at the renamed item, not the one whose condition followed", () => {
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "a", type: "boolean", text: "A" },
        {
          linkId: "b",
          type: "string",
          text: "B",
          enableWhen: [{ question: "a", operator: "=", answerBoolean: true }],
        },
      ],
    };
    const before = fromQuestionnaire(q);
    const after = produce(before, (d) => {
      at(d.items, 0).data.linkId = "a2";
      renameLinkIdReferences(d, "a", "a2");
    });
    // Undoing with B selected still shows A's link ID.
    expect(focusOfChange(after, before, at(before.items, 1).uid)).toMatchObject(
      {
        select: at(before.items, 0).uid,
        elements: ["linkId"],
      },
    );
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

describe("history list from the keyboard", () => {
  it("opens with ↓, moves with the arrows and closes with Escape", async () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "a", type: "string", text: "A" }],
    });
    const uid = at(store.getState().document.items, 0).uid;
    store.updateItem(uid, (d) => {
      d.text = "B";
    });
    store.updateItem(uid, (d) => {
      d.prefix = "1.";
    });
    const { getByRole, queryByRole } = render(<AnvilEditor store={store} />);
    const button = getByRole("button", { name: "Undo (⌘Z)" });

    button.focus();
    fireEvent.keyDown(button, { key: "ArrowDown" });
    const menu = getByRole("menu", { name: "Undo history" });
    const entries = within(menu).getAllByRole("menuitem");
    const first = at(entries, 0);
    const second = at(entries, 1);
    await waitFor(() => expect(document.activeElement).toBe(first));
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowDown" });
    expect(document.activeElement).toBe(first); // wraps around
    fireEvent.keyDown(first, { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
