//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  type EditorStore,
  toQuestionnaire,
  walkItems,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { GroveProvider } from "@schmiedmayerlab/grove-design-system/GroveProvider";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { type ComponentProps, useState } from "react";
import { AnvilEditor, useEditor } from "../src";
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

const router = { Link: (props: ComponentProps<"a">) => <a {...props} /> };

/** An editor whose GroveProvider renders portals into an element beside it. */
const EmbeddedEditor = ({ store }: { store: EditorStore }) => {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  return (
    <>
      <div data-testid="host" ref={setRoot} />
      <GroveProvider router={router} root={root}>
        <AnvilEditor store={store} />
      </GroveProvider>
    </>
  );
};

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 10)));

/** Presses a button of an open dialog and waits until the dialog is gone. */
const settleDialog = async (name: string | RegExp, button: string | RegExp) => {
  const dialog = await screen.findByRole("dialog", { name });
  fireEvent.click(within(dialog).getByRole("button", { name: button }));
  await settle();
  expect(screen.queryByRole("dialog")).toBeNull();
};

/** Presses `target` by touch long enough to open its context menu, with fake timers. */
const longPress = (target: HTMLElement) => {
  fireEvent.pointerDown(target, { pointerType: "touch" });
  act(() => {
    vi.advanceTimersByTime(1000);
  });
};

describe("focus after a dialog", () => {
  /** A host button that asks for a confirmation, and can disable itself while it is open. */
  const AskButton = ({ disables }: { disables?: boolean }) => {
    const { confirm } = useEditor();
    const [disabled, setDisabled] = useState(false);
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setDisabled(disables === true);
          void confirm({ title: "Go ahead?" });
        }}
      >
        Ask
      </button>
    );
  };

  it("returns to the button that opened the dialog", async () => {
    const store = createEditorStore(q);
    render(<AnvilEditor store={store} toolbar={{ end: <AskButton /> }} />);
    const ask = screen.getByRole("button", { name: "Ask" });
    ask.focus();
    fireEvent.click(ask);
    await settleDialog("Go ahead?", "Cancel");
    expect(document.activeElement).toBe(ask);
  });

  it("goes to the selected row when the opener is disabled or nothing had the focus", async () => {
    const store = createEditorStore(q);
    render(
      <AnvilEditor store={store} toolbar={{ end: <AskButton disables /> }} />,
    );
    const ask = screen.getByRole("button", { name: "Ask" });
    ask.focus();
    fireEvent.click(ask);
    await settleDialog("Go ahead?", "Cancel");
    const selected = screen.getByRole("treeitem", { selected: true });
    expect(document.activeElement).toBe(selected);

    cleanup();
    render(<AnvilEditor store={store} toolbar={{ end: <AskButton /> }} />);
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await settleDialog("Go ahead?", "Cancel");
    expect(document.activeElement).toBe(
      screen.getByRole("treeitem", { selected: true }),
    );
  });

  it("stays in its own editor when a page holds two", async () => {
    render(
      <>
        <section aria-label="first">
          <AnvilEditor store={createEditorStore(q)} />
        </section>
        <AnvilEditor store={createEditorStore(q)} />
        <AnvilEditor store={createEditorStore(q)} />
      </>,
    );
    const outline = at(
      screen.getAllByRole("navigation", { name: "Questionnaire outline" }),
      2,
    );
    fireEvent.contextMenu(
      within(outline).getByRole("treeitem", { name: /Mood\?/ }),
    );
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: /Delete/,
      }),
    );
    await settleDialog("Delete “Mood?”?", "Delete");
    expect(document.activeElement).toBe(
      within(outline).getByRole("treeitem", { selected: true }),
    );
  });
});

describe("outline context menu", () => {
  it("opens on right-click, selects the item and runs an action", () => {
    const { getByRole, queryByRole, store, uids, row, linkIds } = setup();
    fireEvent.contextMenu(row("mood"), { clientX: 40, clientY: 60 });
    expect(store.getState().selection).toBe(uids.get("mood"));
    const menu = getByRole("menu", { name: "Actions for “Mood?”" });
    expect(
      within(menu)
        .getByRole("menuitem", { name: /Move up/ })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(
      within(menu)
        .getByRole("menuitem", { name: /Move out of parent item/ })
        .getAttribute("aria-disabled"),
    ).toBe("true");

    fireEvent.click(within(menu).getByRole("menuitem", { name: /Move down/ }));
    expect(linkIds()).toEqual(["sleep", "mood"]);
    expect(queryByRole("menu")).toBeNull();
  });

  it("opens on a right-click on another row while a row has the focus", async () => {
    const { container, getByRole, store, uids, row } = setup();
    act(() => row("sleep").focus());
    fireEvent.contextMenu(row("mood"));
    expect(store.getState().selection).toBe(uids.get("mood"));
    const menu = getByRole("menu", { name: "Actions for “Mood?”" });
    // Escape returns the focus to the row the menu was for.
    fireEvent.keyDown(menu, { key: "Escape" });
    // The menu gives the focus back after a timer.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.activeElement).toBe(row("mood"));
    // So for the questionnaire's row.
    const root = defined(
      container.querySelector<HTMLElement>(".anvil-row-root"),
      "the questionnaire row",
    );
    fireEvent.contextMenu(root);
    expect(store.getState().selection).toBeNull();
    expect(
      getByRole("menu", { name: "Questionnaire actions" }).isConnected,
    ).toBe(true);
  });

  it("moves the focus with the selection again after a menu that closed without its own callback", async () => {
    const { container, getByRole, queryByRole, store, uid, row } = setup();
    const tree = getByRole("tree");
    const arrowDown = () => fireEvent.keyDown(tree, { key: "ArrowDown" });

    // A host that prevents the context menu event: no menu opens.
    const prevent = (event: Event) => event.preventDefault();
    container.addEventListener("contextmenu", prevent, { capture: true });
    act(() => row("mood").focus());
    fireEvent.contextMenu(row("mood"));
    container.removeEventListener("contextmenu", prevent, { capture: true });
    expect(queryByRole("menu")).toBeNull();
    arrowDown();
    expect(store.getState().selection).toBe(uid("sleep"));
    expect(document.activeElement).toBe(row("sleep"));

    // The editor hidden while a menu is open: the menu closes.
    fireEvent.contextMenu(row("mood"));
    expect(queryByRole("menu")).not.toBeNull();
    act(() => container.setAttribute("hidden", ""));
    await waitFor(() => expect(queryByRole("menu")).toBeNull());
    act(() => container.removeAttribute("hidden"));
    act(() => row("mood").focus());
    arrowDown();
    expect(store.getState().selection).toBe(uid("sleep"));
    expect(document.activeElement).toBe(row("sleep"));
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

  it("works from the keyboard and gives focus back to the row", async () => {
    const { getByRole, queryByRole, row, store, uid } = setup();
    // Radix moves the focus between menu items after the key event.
    const press = async (key: string) => {
      fireEvent.keyDown(defined(document.activeElement, "the focus"), { key });
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    };
    act(() => store.select(uid("hours")));
    row("hours").focus();
    fireEvent.keyDown(row("hours"), { key: "F10", shiftKey: true });
    const menu = getByRole("menu", { name: "Actions for “Hours?”" });
    expect(menu.contains(document.activeElement)).toBe(true);
    // Moving between items is Radix's roving focus; the submenu keys are checked here.
    within(menu).getByRole("menuitem", { name: "Add item inside" }).focus();
    await press("ArrowRight");
    const sub = getByRole("menu", { name: "Add item inside" });
    expect(sub.contains(document.activeElement)).toBe(true);
    await press("ArrowLeft");
    expect(queryByRole("menu", { name: "Add item inside" })).toBeNull();
    await press("Escape");
    expect(queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(row("hours"));
  });

  it("leaves the keyboard on the row of a long press after Escape", async () => {
    const { getByRole, row, store, uid } = setup();
    act(() => store.select(uid("mood")));
    vi.useFakeTimers();
    try {
      longPress(row("sleep"));
      fireEvent.keyDown(getByRole("menu"), { key: "Escape" });
      act(() => {
        vi.runOnlyPendingTimers();
      });
    } finally {
      vi.useRealTimers();
    }
    expect(document.activeElement).toBe(row("sleep"));
    fireEvent.keyDown(row("sleep"), { key: "Delete" });
    expect(
      await screen.findByRole("dialog", { name: "Delete “Sleep”?" }),
    ).toBeTruthy();
  });

  it("selects nothing that is gone when a long-press menu closes", () => {
    const { getByRole, row, store, rerender } = setup();
    const escape = () => {
      fireEvent.keyDown(getByRole("menu"), { key: "Escape" });
      act(() => {
        vi.runOnlyPendingTimers();
      });
    };
    vi.useFakeTimers();
    try {
      longPress(row("sleep"));
      act(() => store.load({ resourceType: "Questionnaire", status: "draft" }));
      escape();
      expect(store.getState().selection).toBeNull();
      expect(document.activeElement).toBe(
        getByRole("treeitem", { selected: true }),
      );

      act(() => store.load(q));
      longPress(getByRole("treeitem", { name: /Mood/ }));
      expect(getByRole("menu")).toBeTruthy();
      // The outline starts anew with the other store, which closes the menu.
      rerender(<AnvilEditor store={createEditorStore(q)} />);
      act(() => {
        vi.runOnlyPendingTimers();
      });
      expect(store.getState().selection).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("collapses from a long press while an item inside is selected", () => {
    const { getByRole, row, store, uid } = setup();
    const choose = (name: string) => {
      fireEvent.click(
        within(getByRole("menu")).getByRole("menuitem", { name }),
      );
      act(() => {
        vi.runOnlyPendingTimers();
      });
    };
    vi.useFakeTimers();
    try {
      act(() => store.select(uid("hours")));
      longPress(row("sleep"));
      choose("Collapse");
      expect(row("sleep").getAttribute("aria-expanded")).toBe("false");

      fireEvent.click(row("sleep").querySelector("button") as HTMLElement);
      act(() => store.select(uid("hours")));
      longPress(getByRole("treeitem", { name: /Check-in/ }));
      choose("Collapse all");
      expect(row("sleep").getAttribute("aria-expanded")).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves the focus where it went after the menu closed", async () => {
    const { getByRole, row, store, uid } = setup();
    const field = document.createElement("input");
    document.body.append(field);
    try {
      fireEvent.contextMenu(row("mood"));
      fireEvent.click(
        within(getByRole("menu")).getByRole("menuitem", { name: /Duplicate/ }),
      );
      field.focus();
      await settle();
      expect(document.activeElement).toBe(field);
      expect(store.getState().selection).not.toBe(uid("mood"));
    } finally {
      field.remove();
    }
  });

  it("leaves the keyboard on the row an action selected", async () => {
    const { getByRole, row, linkIds, store } = setup();
    fireEvent.contextMenu(row("mood"));
    fireEvent.click(
      within(getByRole("menu")).getByRole("menuitem", { name: /Duplicate/ }),
    );
    await settle();
    const copy = getByRole("treeitem", { selected: true });
    expect(copy.dataset.uid).toBe(store.getState().selection);
    expect(document.activeElement).toBe(copy);
    fireEvent.keyDown(copy, { key: "ArrowUp", altKey: true });
    expect(linkIds()).toEqual(["mood-copy", "mood", "sleep"]);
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

  it("keeps its target when the open menu itself is right-clicked", () => {
    const { getByRole, store, uids, row } = setup();
    fireEvent.contextMenu(row("mood"));
    const menu = getByRole("menu", { name: "Actions for “Mood?”" });
    fireEvent.contextMenu(
      within(menu).getByRole("menuitem", { name: /Duplicate/ }),
    );
    expect(store.getState().selection).toBe(uids.get("mood"));
    expect(getByRole("menu", { name: "Actions for “Mood?”" })).toBeTruthy();
  });

  it("moves to another row on a right-click there", () => {
    const { getByRole, queryByRole, store, uids, row } = setup();
    fireEvent.contextMenu(row("mood"));
    expect(getByRole("menu", { name: "Actions for “Mood?”" })).toBeTruthy();
    fireEvent.contextMenu(row("sleep"));
    expect(store.getState().selection).toBe(uids.get("sleep"));
    expect(getByRole("menu", { name: "Actions for “Sleep”" })).toBeTruthy();
    expect(queryByRole("menu", { name: "Actions for “Mood?”" })).toBeNull();
  });

  it("leaves the focus in a field that a click outside moved it to", async () => {
    const { getByRole, queryByRole, row } = setup();
    fireEvent.contextMenu(row("mood"));
    expect(getByRole("menu")).toBeTruthy();
    // Radix starts listening for outside presses after the menu opened.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const field = within(getByRole("main", { name: "Properties" })).getByRole(
      "textbox",
      { name: "Question" },
    );
    fireEvent.pointerDown(field);
    act(() => field.focus());
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it("renders menus and dialogs into the editor's own element by default", () => {
    const { getByRole, container } = setup();
    const portals = defined(
      container.querySelector<HTMLElement>("[data-anvil-portals]"),
      "the editor's portal element",
    );
    fireEvent.pointerDown(
      within(
        getByRole("navigation", { name: "Questionnaire outline" }),
      ).getByRole("button", { name: "Add item" }),
      { button: 0, ctrlKey: false },
    );
    expect(portals.contains(getByRole("menu"))).toBe(true);
    fireEvent.keyDown(getByRole("menu"), { key: "Escape" });
    fireEvent.contextMenu(getByRole("treeitem", { name: /Sleep/ }));
    const menu = getByRole("menu", { name: "Actions for “Sleep”" });
    expect(portals.contains(menu)).toBe(true);
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Add item inside" }),
    );
    expect(
      portals.contains(getByRole("menu", { name: "Add item inside" })),
    ).toBe(true);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Delete/ }));
    expect(portals.contains(getByRole("dialog"))).toBe(true);
  });

  it("renders menus and dialogs into a dialog element around the editor", () => {
    const store = createEditorStore(q);
    const { getByRole, getByTestId } = render(
      <dialog open data-testid="modal">
        <AnvilEditor store={store} />
      </dialog>,
    );
    const modal = getByTestId("modal");
    fireEvent.contextMenu(getByRole("treeitem", { name: /Sleep/ }));
    const menu = getByRole("menu", { name: "Actions for “Sleep”" });
    expect(menu.parentElement?.parentElement).toBe(modal);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Delete/ }));
    expect(modal.contains(getByRole("dialog", { name: /Delete/ }))).toBe(true);
  });

  it("renders menus and dialogs into the root of the surrounding GroveProvider", () => {
    const store = createEditorStore(q);
    const { getByRole, getByTestId } = render(<EmbeddedEditor store={store} />);
    const host = getByTestId("host");
    fireEvent.contextMenu(getByRole("treeitem", { name: /Sleep/ }));
    const menu = getByRole("menu", { name: "Actions for “Sleep”" });
    expect(host.contains(menu)).toBe(true);
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Add item inside" }),
    );
    expect(host.contains(getByRole("menu", { name: "Add item inside" }))).toBe(
      true,
    );
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Delete/ }));
    expect(host.contains(getByRole("dialog"))).toBe(true);
  });

  it("returns the focus to the row after the delete confirmation is dismissed", async () => {
    const { getByRole, row, linkIds } = setup();
    fireEvent.contextMenu(row("mood"));
    fireEvent.click(
      within(getByRole("menu")).getByRole("menuitem", { name: /Delete/ }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Delete “Mood?”?",
    });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(linkIds()).toEqual(["mood", "sleep"]);
    expect(document.activeElement).toBe(row("mood"));
  });

  it("moves the focus to the newly selected row after a confirmed delete", async () => {
    const { getByRole, row, linkIds, store } = setup();
    fireEvent.contextMenu(row("mood"));
    fireEvent.click(
      within(getByRole("menu")).getByRole("menuitem", { name: /Delete/ }),
    );
    await settleDialog("Delete “Mood?”?", "Delete");
    expect(linkIds()).toEqual(["sleep"]);
    expect(document.activeElement).toBe(row("sleep"));

    fireEvent.keyDown(row("sleep"), { key: "Delete" });
    await settleDialog(/^Delete “Sleep”/, "Delete");
    expect(store.getState().document.items).toEqual([]);
    expect(document.activeElement).toBe(
      getByRole("treeitem", { selected: true }),
    );
  });

  it("closes on a click outside", async () => {
    const { getByRole, queryByRole, row } = setup();
    fireEvent.contextMenu(row("mood"));
    expect(getByRole("menu")).toBeTruthy();
    // Radix starts listening for outside presses after the menu opened.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    fireEvent.pointerDown(document.body);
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
    const { getByRole, container } = render(<AnvilEditor store={store} />);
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
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.getAttribute("title")).toBe(reason);
    fireEvent.keyDown(item, { key: "Escape" });

    fireEvent.keyDown(row, { key: "ArrowRight", altKey: true });
    expect(
      await screen.findByText(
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
