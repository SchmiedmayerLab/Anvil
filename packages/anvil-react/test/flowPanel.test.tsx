//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  flattenItems,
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const yes = { valueCoding: { code: "y", display: "Yes" } };
const no = { valueCoding: { code: "n", display: "No" } };

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Habits",
  item: [
    {
      linkId: "smoke",
      type: "choice",
      text: "Do you smoke?",
      answerOption: [yes, no],
    },
    {
      linkId: "details",
      type: "group",
      text: "Smoking details",
      enableWhen: [
        { question: "smoke", operator: "=", answerCoding: { code: "y" } },
      ],
      item: [
        { linkId: "packs", type: "integer", text: "Packs per day" },
        {
          linkId: "quit",
          type: "boolean",
          text: "Tried to quit?",
          enableBehavior: "any",
          enableWhen: [
            { question: "packs", operator: ">=", answerInteger: 1 },
            { question: "later", operator: "=", answerInteger: 3 },
          ],
        },
      ],
    },
    {
      linkId: "ghost",
      type: "string",
      text: "Ghost question",
      enableWhen: [{ question: "gone", operator: "=", answerString: "x" }],
    },
    { linkId: "later", type: "string", text: "Anything else?" },
  ],
};

const setup = () => {
  const errors = vi.spyOn(console, "error");
  const store = createEditorStore(q);
  const utils = render(<AnvilEditor store={store} />);
  fireEvent.click(utils.getByRole("button", { name: "Flow" }));
  const tree = () =>
    within(utils.getByRole("tree", { name: "Questionnaire flow" }));
  const uidOf = (linkId: string) =>
    flattenItems(store.getState().document.items).find(
      (item) => item.data.linkId === linkId,
    )?.uid;
  const row = (name: RegExp) => tree().getByRole("treeitem", { name });
  return { ...utils, store, tree, uidOf, row, errors };
};

describe("flow panel", () => {
  it("lists every item and condition as a tree with a summary", () => {
    const { tree, getByRole, errors } = setup();
    expect(getByRole("tab", { name: "Flow" })).toHaveProperty(
      "ariaSelected",
      "true",
    );
    const rows = tree().getAllByRole("treeitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Choice, Do you smoke?, linkId smoke, 1 condition depends on it",
      "Group, Smoking details, linkId details",
      "when smoke = Yes (y)",
      "Integer, Packs per day, linkId packs, 1 condition depends on it",
      "Boolean, Tried to quit?, linkId quit",
      "when packs ≥ 1",
      'or later = 3, Refers to a later item, "later" is a string question; comparing it with a Integer never matches',
      "String, Ghost question, linkId ghost, never shown",
      "when gone = “x”, No item has this linkId",
      "String, Anything else?, linkId later, 1 condition depends on it",
    ]);
    expect(rows.map((r) => r.getAttribute("aria-level"))).toEqual([
      "1",
      "1",
      "2",
      "2",
      "2",
      "3",
      "3",
      "1",
      "2",
      "1",
    ]);
    // The finding the status does not cover is visible, not only a tooltip.
    expect(rows[6]?.textContent).toBe(
      'orlater = 3Refers to a later item; "later" is a string question; comparing it with a Integer never matches',
    );
    const flowTree = getByRole("tree", { name: "Questionnaire flow" });
    const summary = document.getElementById(
      flowTree.getAttribute("aria-describedby") ?? "",
    );
    expect(summary?.textContent).toBe(
      "6 items, 4 conditions. 1 item can never be shown. 1 condition refers to no item. 1 condition refers to a later item.",
    );
    expect(errors).not.toHaveBeenCalled();
  });

  it("draws an edge per condition and marks findings on it", () => {
    const { container, uidOf } = setup();
    const edges = [...container.querySelectorAll(".anvil-flow-edge")];
    const ghost = `${uidOf("ghost")}#0`;
    expect(edges.map((edge) => edge.getAttribute("data-edge"))).toEqual([
      `${uidOf("details")}#0`,
      `${uidOf("quit")}#0`,
      `${uidOf("quit")}#1`,
      ghost,
    ]);
    expect(edges[0]?.getAttribute("class")).toBe("anvil-flow-edge");
    // A later item: dashed, and the validation warning gives the color.
    expect(edges[2]?.getAttribute("class")).toContain("anvil-flow-edge-later");
    expect(edges[2]?.getAttribute("class")).toContain(
      "anvil-flow-edge-warning",
    );
    // The condition on the missing "gone" has a stub in the error color.
    expect(edges[3]?.getAttribute("class")).toContain(
      "anvil-flow-edge-missing",
    );
    expect(edges[3]?.getAttribute("class")).toContain("anvil-flow-edge-error");
  });

  it("renders imported values of the wrong type without failing", () => {
    const errors = vi.spyOn(console, "error");
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "c", type: "choice", text: 12, answerOption: "abc" },
        {
          linkId: { a: 1 },
          text: "Odd linkId",
          type: "string",
          enableWhen: [{ question: "c", operator: "=", answerCoding: null }],
        },
      ],
    } as unknown as Questionnaire);
    const { getByRole } = render(<AnvilEditor store={store} />);
    fireEvent.click(getByRole("button", { name: "Flow" }));
    const rows = within(
      getByRole("tree", { name: "Questionnaire flow" }),
    ).getAllByRole("treeitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Choice, linkId c, 1 condition depends on it",
      "String, Odd linkId",
      "when c = (no answer), Questionnaire.item[1].enableWhen[0].answerCoding must be an object",
    ]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("selects the item of a clicked row and follows selections made elsewhere", () => {
    const { store, row, uidOf, getByRole, container } = setup();
    fireEvent.click(row(/Packs per day/));
    expect(store.getState().selection).toBe(uidOf("packs"));
    expect(
      within(getByRole("main", { name: "Properties" })).getByDisplayValue(
        "packs",
      ),
    ).toBeTruthy();
    expect(row(/Packs per day/).getAttribute("aria-selected")).toBe("true");
    expect(row(/Packs per day/).tabIndex).toBe(0);
    // Edges of the selected item stand out.
    const selected = [
      ...container.querySelectorAll(".anvil-flow-edge-selected"),
    ].map((edge) => edge.getAttribute("data-edge"));
    expect(selected).toEqual([`${uidOf("quit")}#0`]);

    // A condition row selects the item that has the condition.
    fireEvent.click(row(/packs ≥ 1/));
    expect(store.getState().selection).toBe(uidOf("quit"));
    expect(row(/packs ≥ 1/).tabIndex).toBe(0);

    act(() => store.select(uidOf("later") ?? null));
    expect(row(/Anything else/).getAttribute("aria-selected")).toBe("true");
    expect(row(/Anything else/).tabIndex).toBe(0);
    expect(row(/packs ≥ 1/).tabIndex).toBe(-1);

    // Clicking a condition's question goes to that question.
    fireEvent.click(within(row(/smoke = Yes/)).getByText("smoke"));
    expect(store.getState().selection).toBe(uidOf("smoke"));
    // Without a question to go to, the click selects the item of the condition.
    fireEvent.click(within(row(/gone = /)).getByText("gone"));
    expect(store.getState().selection).toBe(uidOf("ghost"));
  });

  it("moves through the rows with the keyboard", () => {
    const { store, row, tree, uidOf } = setup();
    const first = row(/Do you smoke/);
    act(() => first.focus());
    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement ?? document.body, { key });
    const focused = () => document.activeElement?.textContent;

    press("ArrowDown");
    expect(store.getState().selection).toBe(uidOf("details"));
    expect(focused()).toContain("Smoking details");
    press("ArrowRight");
    expect(focused()).toBe("whensmoke = Yes (y)");
    expect(store.getState().selection).toBe(uidOf("details"));
    // Enter on a condition goes to the question it refers to.
    press("Enter");
    expect(store.getState().selection).toBe(uidOf("smoke"));
    expect(focused()).toContain("Do you smoke");
    press("End");
    expect(store.getState().selection).toBe(uidOf("later"));
    press("ArrowUp");
    expect(focused()).toContain("No item has this linkId");
    // The missing question has no row, so Enter stays.
    press("Enter");
    expect(store.getState().selection).toBe(uidOf("ghost"));
    press("ArrowLeft");
    expect(focused()).toContain("Ghost question");
    press("Home");
    expect(store.getState().selection).toBe(uidOf("smoke"));
    // ← on a nested item goes to its group.
    act(() => store.select(uidOf("packs") ?? null));
    expect(focused()).toContain("Packs per day");
    press("ArrowLeft");
    expect(store.getState().selection).toBe(uidOf("details"));
    expect(
      tree()
        .getAllByRole("treeitem")
        .filter((r) => r.tabIndex === 0),
    ).toHaveLength(1);
  });

  it("updates when the document changes and says when there are no items", () => {
    const { store, tree, uidOf, getByText } = setup();
    act(() => {
      store.updateItem(uidOf("ghost") ?? "", (item) => {
        item.enableWhen = [
          { question: "smoke", operator: "exists", answerBoolean: true },
        ];
      });
    });
    expect(tree().queryByText(/Never shown/)).toBeNull();
    act(() => store.load('{"resourceType":"Questionnaire","status":"draft"}'));
    expect(getByText("No items yet.")).toBeTruthy();
  });
});
