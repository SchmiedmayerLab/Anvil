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
  within,
} from "@testing-library/react";
import { AnvilEditor } from "../src";
import { defined } from "../src/assert";
import { at, doNothing } from "./helpers";

afterEach(cleanup);

const SD = "http://hl7.org/fhir/StructureDefinition";
const S = "http://example.org/s";
const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  contained: [
    {
      resourceType: "ValueSet",
      id: "vs",
      status: "active",
      compose: {
        include: [
          { system: S, concept: [{ code: "x" }, { code: "y" }, { code: "z" }] },
        ],
      },
    },
  ],
  item: [
    {
      linkId: "c",
      type: "choice",
      text: "Pick",
      answerOption: [
        { valueCoding: { system: S, code: "a" } },
        { valueCoding: { system: S, code: "b" }, initialSelected: true },
        { valueCoding: { system: S, code: "c" } },
      ],
    },
    {
      linkId: "v",
      type: "choice",
      text: "From the value set",
      answerValueSet: "#vs",
    },
    {
      linkId: "w",
      type: "quantity",
      text: "Weight",
      extension: [
        { url: `${SD}/questionnaire-unitOption`, valueCoding: { code: "kg" } },
        { url: `${SD}/questionnaire-hidden`, valueBoolean: false },
        {
          url: `${SD}/questionnaire-unitOption`,
          valueCoding: { code: "[lb_av]" },
        },
      ],
    },
  ],
};

/** Drag a handle onto a row. jsdom has no layout, so the drop lands before the row. */
const drag = (handle: HTMLElement, row: HTMLElement) => {
  const dataTransfer = {
    setData: doNothing,
    getData: () => "",
    types: [] as string[],
    effectAllowed: "",
    dropEffect: "",
  };
  fireEvent.dragStart(handle, { dataTransfer });
  fireEvent.dragOver(row, { dataTransfer });
  fireEvent.drop(row, { dataTransfer });
  fireEvent.dragEnd(handle, { dataTransfer });
};

/** The first row of the list that holds `handle`. */
const firstRow = (handle: HTMLElement) =>
  at([...defined(handle.closest("ol"), "the list").children], 0) as HTMLElement;

const setup = (index: number) => {
  const store = createEditorStore(q);
  act(() => store.select(at(store.getState().document.items, index).uid));
  const utils = render(<AnvilEditor store={store} />);
  const item = () => at(toQuestionnaire(store.getState().document).item, index);
  const optionCodes = () =>
    defined(item().answerOption, "the answer options").map(
      (o) => defined(o.valueCoding, "the option coding").code,
    );
  return { ...utils, store, item, optionCodes };
};

describe("drag to reorder", () => {
  it("reorders answer options by their handles, with no up/down buttons left", () => {
    const { getByRole, queryByRole, item, optionCodes } = setup(0);
    expect(queryByRole("button", { name: /Move option up/ })).toBeNull();
    const handle = getByRole("button", { name: "Move option 3" });
    drag(handle, firstRow(handle));
    expect(optionCodes()).toEqual(["c", "a", "b"]);
    // The whole option moves, including "initially selected".
    expect(at(item().answerOption, 2).initialSelected).toBe(true);
  });

  it("moves a row with the arrow keys on its handle", () => {
    const { getByRole, optionCodes } = setup(0);
    fireEvent.keyDown(getByRole("button", { name: "Move option 1" }), {
      key: "ArrowDown",
    });
    expect(optionCodes()).toEqual(["b", "a", "c"]);
    fireEvent.keyDown(getByRole("button", { name: "Move option 1" }), {
      key: "End",
    });
    expect(optionCodes()).toEqual(["a", "c", "b"]);
    // Nothing happens past the ends.
    fireEvent.keyDown(getByRole("button", { name: "Move option 1" }), {
      key: "ArrowUp",
    });
    expect(optionCodes()).toEqual(["a", "c", "b"]);
  });

  it("reorders the codes of a value set", () => {
    const { getByRole, store } = setup(1);
    const editor = within(getByRole("region", { name: "Value set vs" }));
    const handle = editor.getByRole("button", { name: "Move code 2" });
    drag(handle, firstRow(handle));
    const vs = at(
      toQuestionnaire(store.getState().document).contained,
      0,
    ) as unknown as {
      compose: { include: Array<{ concept: Array<{ code: string }> }> };
    };
    expect(at(vs.compose.include, 0).concept.map((c) => c.code)).toEqual([
      "y",
      "x",
      "z",
    ]);
  });

  it("reorders units without moving other extensions", () => {
    const { getByRole, item } = setup(2);
    const handle = getByRole("button", { name: "Move unit 2" });
    drag(handle, firstRow(handle));
    expect(
      defined(item().extension, "the extensions").map(
        (extension) =>
          extension.valueCoding?.code ?? extension.url.split("-").at(-1),
      ),
    ).toEqual(["[lb_av]", "hidden", "kg"]);
  });
});
