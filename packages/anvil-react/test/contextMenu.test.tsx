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
  walkItems,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { AnvilEditor } from "../src";
import { defined } from "../src/assert";
import { at } from "./helpers";

afterEach(cleanup);

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Check-in",
  item: [
    { linkId: "mood", type: "string", text: "Mood?" },
    {
      linkId: "sleep",
      type: "group",
      text: "Sleep",
      item: [{ linkId: "hours", type: "decimal", text: "Hours?" }],
    },
  ],
};

const setup = () => {
  const store = createEditorStore(q);
  const utils = render(<AnvilEditor store={store} />);
  const uids = new Map<string, string>();
  walkItems(store.getState().document.items, (i) => {
    uids.set(i.data.linkId, i.uid);
    return undefined;
  });
  const uid = (linkId: string) =>
    defined(uids.get(linkId), `the uid of ${linkId}`);
  const row = (linkId: string) =>
    defined(
      utils.container.querySelector<HTMLElement>(
        `.anvil-row-item[data-uid="${uid(linkId)}"]`,
      ),
      `the row of ${linkId}`,
    );
  const linkIds = () =>
    defined(toQuestionnaire(store.getState().document).item, "the items").map(
      (i) => i.linkId,
    );
  return { ...utils, store, uids, uid, row, linkIds };
};

describe("outline context menu", () => {
  it("opens on right-click, selects the item and runs an action", () => {
    const { getByRole, queryByRole, store, uids, row, linkIds } = setup();
    fireEvent.contextMenu(row("mood"), { clientX: 40, clientY: 60 });
    expect(store.getState().selection).toBe(uids.get("mood"));
    const menu = getByRole("menu", { name: "Actions for “Mood?”" });
    expect(
      within(menu).getByRole("menuitem", { name: /Move up/ }),
    ).toHaveProperty("disabled", true);
    expect(
      within(menu).getByRole("menuitem", { name: /Move out of parent item/ }),
    ).toHaveProperty("disabled", true);

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Move down/ }));
    expect(linkIds()).toEqual(["sleep", "mood"]);
    expect(queryByRole("menu")).toBeNull();
  });

  it("adds items from a submenu of templates", () => {
    const { getByRole, row, store } = setup();
    fireEvent.contextMenu(row("sleep"));
    const menu = getByRole("menu", { name: "Actions for “Sleep”" });
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Add item inside" }),
    );
    fireEvent.click(
      within(getByRole("menu", { name: "Add item inside" })).getByRole(
        "menuitem",
        { name: "Boolean" },
      ),
    );
    const group = at(toQuestionnaire(store.getState().document).item, 1);
    expect(defined(group.item, "the group items").map((i) => i.type)).toEqual([
      "decimal",
      "boolean",
    ]);
  });

  it("works from the keyboard and gives focus back to the row", () => {
    const { getByRole, queryByRole, row, store, uid } = setup();
    const focused = () =>
      defined(document.activeElement, "the focused element");
    act(() => store.select(uid("hours")));
    row("hours").focus();
    fireEvent.keyDown(row("hours"), { key: "F10", shiftKey: true });
    const menu = getByRole("menu", { name: "Actions for “Hours?”" });
    const first = at(within(menu).getAllByRole("menuitem"), 0);
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      within(menu).getByRole("menuitem", { name: "Add item inside" }),
    );
    fireEvent.keyDown(focused(), { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(focused(), { key: "ArrowDown" });
    fireEvent.keyDown(focused(), { key: "ArrowRight" });
    const sub = getByRole("menu", { name: "Add item inside" });
    expect(sub.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(focused(), { key: "ArrowLeft" });
    expect(queryByRole("menu", { name: "Add item inside" })).toBeNull();
    fireEvent.keyDown(focused(), { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(row("hours"));
  });

  it("copies the link ID and asks before deleting", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const { getByRole, row, linkIds } = setup();
    fireEvent.contextMenu(row("mood"));
    await act(() => {
      fireEvent.click(
        within(getByRole("menu")).getByRole("menuitem", {
          name: "Copy link ID",
        }),
      );
      return Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("mood");

    fireEvent.contextMenu(row("mood"));
    await act(() => {
      fireEvent.click(
        within(getByRole("menu")).getByRole("menuitem", { name: /Delete/ }),
      );
      return Promise.resolve();
    });
    expect(
      screen.getByRole("dialog", { name: "Delete “Mood?”?" }),
    ).toBeTruthy();
    expect(linkIds()).toEqual(["mood", "sleep"]);
  });

  it("closes on a click outside", () => {
    const { getByRole, queryByRole, row } = setup();
    fireEvent.contextMenu(row("mood"));
    expect(getByRole("menu")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(queryByRole("menu")).toBeNull();
  });

  it("collapses and expands everything from the questionnaire row", () => {
    const { container, getByRole, queryByRole } = setup();
    const root = defined(
      container.querySelector<HTMLElement>(".anvil-row-root"),
      "the questionnaire row",
    );
    fireEvent.contextMenu(root);
    fireEvent.click(
      within(getByRole("menu", { name: "Questionnaire actions" })).getByRole(
        "menuitem",
        { name: "Collapse all" },
      ),
    );
    expect(queryByRole("treeitem", { name: /Hours\?/ })).toBeNull();
    fireEvent.contextMenu(root);
    fireEvent.click(
      within(getByRole("menu")).getByRole("menuitem", { name: "Expand all" }),
    );
    expect(getByRole("treeitem", { name: /Hours\?/ })).toBeTruthy();
  });
});

describe("nesting rules", () => {
  const withDisplay: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "intro", type: "display", text: "Intro" },
      { linkId: "q1", type: "boolean", text: "Question?" },
    ],
  };

  it("agree between the header, the menu and the keyboard when the item above is a display item", async () => {
    const store = createEditorStore(withDisplay);
    const uid = at(store.getState().document.items, 1).uid;
    act(() => store.select(uid));
    const { getByRole, getByText, container } = render(
      <AnvilEditor store={store} />,
    );
    const reason =
      "The item above is a display item, and display items cannot contain other items";

    const header = within(getByRole("main", { name: "Properties" })).getByRole(
      "button",
      { name: "Nest in item above (⌥→)" },
    );
    expect(header).toHaveProperty("disabled", true);
    fireEvent.pointerMove(
      defined(header.parentElement, "the tooltip wrapper"),
      {
        pointerType: "mouse",
      },
    );
    expect((await screen.findByRole("tooltip")).textContent).toBe(reason);

    const row = defined(
      container.querySelector<HTMLElement>(
        `.anvil-row-item[data-uid="${uid}"]`,
      ),
      "the question row",
    );
    fireEvent.contextMenu(row);
    const item = within(getByRole("menu")).getByRole("menuitem", {
      name: /Nest in item above/,
    });
    expect(item).toHaveProperty("disabled", true);
    expect(item.getAttribute("title")).toBe(reason);
    fireEvent.keyDown(item, { key: "Escape" });

    fireEvent.keyDown(row, { key: "ArrowRight", altKey: true });
    expect(
      getByText(
        "Can’t nest it: the item above is a display item, and display items cannot contain other items.",
      ),
    ).toBeTruthy();
    expect(
      defined(toQuestionnaire(store.getState().document).item, "the items").map(
        (i) => i.linkId,
      ),
    ).toEqual(["intro", "q1"]);
  });
});
