//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  type EditorDocument,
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
import { AnvilEditor } from "../src";
import { defined } from "../src/assert";
import { at, query } from "./helpers";

afterEach(cleanup);

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Check-in",
  item: [
    { linkId: "mood", type: "string", text: "How do you feel?" },
    {
      linkId: "group",
      type: "group",
      text: "More",
      item: [
        { linkId: "sleep", type: "boolean", text: "Slept well?" },
        {
          linkId: "why",
          type: "string",
          text: "Why not?",
          enableWhen: [
            { question: "sleep", operator: "=", answerBoolean: false },
          ],
        },
      ],
    },
  ],
};

const flashed = (container: HTMLElement) =>
  [...container.querySelectorAll(".anvil-inspector .anvil-flash")].map(
    (el) => el.getAttribute("data-flash-path") ?? el.getAttribute("data-field"),
  );

const undoButton = 'button[aria-label="Undo (⌘Z)"]';

describe("undo and redo in the editor", () => {
  it("lists the undo stack and undoes up to the clicked step", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 0).uid;
    store.updateItem(uid, (d) => {
      d.text = "A";
    });
    store.updateItem(uid, (d) => {
      d.prefix = "1.";
    });
    const { getByRole, queryByRole } = render(<AnvilEditor store={store} />);

    const undo = getByRole("button", { name: "Undo (⌘Z)" });
    expect(queryByRole("menu", { name: "Undo history" })).toBeNull();
    fireEvent.mouseEnter(defined(undo.parentElement, "the undo control"));
    expect(queryByRole("menu", { name: "Undo history" })).toBeNull();
    fireEvent.pointerDown(getByRole("button", { name: "Undo history" }), {
      button: 0,
    });
    const menu = getByRole("menu", { name: "Undo history" });
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "Changed prefix of “A”",
      "Changed text of “A”",
    ]);

    fireEvent.click(at(items, 1));
    expect(at(store.getState().document.items, 0).data).toEqual({
      linkId: "mood",
      type: "string",
      text: "How do you feel?",
    });
    expect(store.getState().canUndo).toBe(false);
  });

  it("selects, highlights and announces what an undo changed, and offers to redo it", async () => {
    const store = createEditorStore(q);
    const why = at(at(store.getState().document.items, 1).children, 1).uid;
    store.updateItem(why, (d) => {
      d.text = "Why?";
    });
    const { container, getByRole } = render(<AnvilEditor store={store} />);

    fireEvent.keyDown(getByRole("tree"), { key: "z", metaKey: true });
    expect(store.getState().selection).toBe(why);
    expect(query(container, '[data-field="core.text"]').classList).toContain(
      "anvil-flash",
    );
    expect(
      query(container, `.anvil-row-item[data-uid="${why}"]`).classList,
    ).toContain("anvil-flash");
    expect(
      query(container, '[data-field="core.linkId"]').classList,
    ).not.toContain("anvil-flash");
    expect(
      await screen.findByText("Undid: Changed text of “Why?”"),
    ).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "Redo" }));
    expect(
      at(at(store.getState().document.items, 1).children, 1).data.text,
    ).toBe("Why?");
    expect(
      await screen.findByText("Redid: Changed text of “Why?”"),
    ).toBeTruthy();
  });

  it("shows questionnaire-level changes on the questionnaire", () => {
    const store = createEditorStore(q);
    act(() => {
      store.select(at(store.getState().document.items, 0).uid);
    });
    store.updateRoot((d) => {
      d.title = "New title";
    });
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(query(container, undoButton));
    expect(store.getState().selection).toBeNull();
    expect(query(container, '[data-field="core.q.title"]').classList).toContain(
      "anvil-flash",
    );
  });
});

describe("highlighting the exact row an undo brings back", () => {
  const vsQ: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "vs",
        status: "active",
        compose: {
          include: [
            {
              system: "http://example.org/s",
              concept: [{ code: "x" }, { code: "y" }, { code: "z" }],
            },
          ],
        },
      },
    ],
    item: [
      { linkId: "c", type: "choice", text: "Pick", answerValueSet: "#vs" },
      {
        linkId: "o",
        type: "choice",
        text: "Options",
        answerOption: [{ valueString: "a" }, { valueString: "b" }],
      },
    ],
  };
  const removeCode = (d: EditorDocument) => {
    const valueSet = at(d.root.contained, 0) as unknown as {
      compose: { include: Array<{ concept: unknown[] }> };
    };
    at(valueSet.compose.include, 0).concept.splice(1, 1);
  };

  it("flashes the code row, not the whole value sets field", () => {
    const store = createEditorStore(vsQ);
    store.update((d) => {
      removeCode(d);
    });
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(query(container, undoButton));
    expect(store.getState().selection).toBeNull();
    expect(flashed(container)).toEqual([
      "root/contained[0].compose.include[0].concept[1]",
    ]);
  });

  it("stays on the question whose value set changed and flashes the row there", () => {
    const store = createEditorStore(vsQ);
    const uid = at(store.getState().document.items, 0).uid;
    act(() => {
      store.select(uid);
    });
    store.update((d) => {
      removeCode(d);
    });
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(query(container, undoButton));
    expect(store.getState().selection).toBe(uid);
    expect(flashed(container)).toEqual([
      "root/contained[0].compose.include[0].concept[1]",
    ]);
  });

  it("flashes the answer option that came back", () => {
    const store = createEditorStore(vsQ);
    const uid = at(store.getState().document.items, 1).uid;
    act(() => {
      store.select(uid);
    });
    store.updateItem(uid, (d) => {
      defined(d.answerOption, "the answer options").splice(0, 1);
    });
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(query(container, undoButton));
    expect(flashed(container)).toEqual([`${uid}/answerOption[0]`]);
    // Redo removes it again: nothing row-sized to point at, so the whole field flashes.
    fireEvent.click(query(container, 'button[aria-label="Redo (⇧⌘Z)"]'));
    expect(flashed(container)).toEqual(["core.answerOption"]);
  });
});

describe("highlighting codes", () => {
  it("flashes the code that came back on an item and on the questionnaire", () => {
    const q3: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      code: [
        { system: "http://loinc.org", code: "1" },
        { system: "http://loinc.org", code: "2" },
      ],
      item: [
        {
          linkId: "a",
          type: "string",
          text: "A",
          code: [
            { system: "http://loinc.org", code: "x" },
            { system: "http://loinc.org", code: "y" },
          ],
        },
      ],
    };
    const store = createEditorStore(q3);
    const uid = at(store.getState().document.items, 0).uid;
    act(() => {
      store.select(uid);
    });
    store.updateItem(uid, (d) => {
      defined(d.code, "the item codes").splice(1, 1);
    });
    store.updateRoot((d) => {
      defined(d.code, "the questionnaire codes").splice(0, 1);
    });
    const { container } = render(<AnvilEditor store={store} />);
    const undo = () => {
      fireEvent.click(query(container, undoButton));
    };

    undo();
    expect(flashed(container)).toEqual(["root/code[0]"]);
    undo();
    expect(store.getState().selection).toBe(uid);
    expect(flashed(container)).toEqual([`${uid}/code[1]`]);
  });
});
