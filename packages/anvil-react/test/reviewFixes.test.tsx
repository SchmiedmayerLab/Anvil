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
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
  screen,
} from "@testing-library/react";
import { AnvilEditor } from "../src";
import { defined } from "../src/assert";
import { at } from "./helpers";

afterEach(cleanup);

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

  it("refuses an empty id or one another resource has, and says why", async () => {
    const store = createEditorStore(q);
    const { getByRole } = render(<AnvilEditor store={store} />);
    const id = within(
      getByRole("region", { name: "Value set a" }),
    ).getByLabelText<HTMLInputElement>("Value set id");

    fireEvent.change(id, { target: { value: "" } });
    fireEvent.blur(id);
    expect(id.value).toBe("a");
    expect(
      await screen.findByText(
        "A value set needs an id; questions refer to it by its id.",
      ),
    ).toBeTruthy();

    fireEvent.change(id, { target: { value: "b" } });
    fireEvent.blur(id);
    expect(id.value).toBe("a");
    expect(
      await screen.findByText(
        "Another contained resource already has the id “b”.",
      ),
    ).toBeTruthy();
    expect(
      defined(toQuestionnaire(store.getState().document).item, "the items").map(
        (i) => i.answerValueSet,
      ),
    ).toEqual(["#a", "#b"]);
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
    await waitFor(() => expect(document.activeElement).toBe(second));
    fireEvent.keyDown(second, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(first)); // wraps around
    fireEvent.keyDown(first, { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
