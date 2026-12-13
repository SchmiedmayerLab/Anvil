//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  removeItem,
  toQuestionnaire,
  walkItems,
  type Questionnaire,
  type QuestionnaireItem,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import {
  AnvilEditor,
  defaultPlugins,
  editorActions,
  ContextMenu,
  definePlugin,
  type AnvilEditorProps,
  type MenuEntry,
} from "../src";
import { defined } from "../src/assert";
import { at, doNothing, query } from "./helpers";

afterEach(() => {
  // The clipboard mock is an own property that restoreAllMocks does not undo.
  Reflect.deleteProperty(navigator, "clipboard");
  cleanup();
  vi.restoreAllMocks();
});

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Check-in",
  item: [
    { linkId: "intro", type: "display", text: "Welcome" },
    { linkId: "mood", type: "string", text: "Mood?" },
    {
      linkId: "sleep",
      type: "group",
      text: "Sleep",
      item: [
        { linkId: "hours", type: "decimal", text: "Hours?" },
        { linkId: "quality", type: "string", text: "Quality?" },
      ],
    },
    { linkId: "notes", type: "string", text: "Notes" },
  ],
};

/** The items as `linkId` or `linkId(children)`, e.g. `sleep(hours,quality)`. */
const shapeOf = (items: readonly QuestionnaireItem[] | undefined): string[] =>
  (items ?? []).map((i) =>
    i.item ? `${i.linkId}(${shapeOf(i.item).join(",")})` : i.linkId,
  );

/** The uid of the item with `linkId`. */
const uidIn = (store: ReturnType<typeof createEditorStore>, linkId: string) => {
  let found: string | undefined;
  walkItems(store.getState().document.items, (i) => {
    if (i.data.linkId === linkId) found = i.uid;
    return undefined;
  });
  return defined(found, `the uid of ${linkId}`);
};

const setup = (
  questionnaire: Questionnaire = q,
  props: Partial<AnvilEditorProps> = {},
) => {
  const store = createEditorStore(questionnaire);
  const utils = render(<AnvilEditor store={store} {...props} />);
  const uid = (linkId: string) => uidIn(store, linkId);
  const row = (linkId: string) =>
    query(
      utils.container,
      `.anvil-row-item[data-uid="${uid(linkId)}"]`,
    ) as HTMLElement;
  const tree = () => utils.getByRole("tree");
  const shape = () =>
    shapeOf(toQuestionnaire(store.getState().document).item).join(" ");
  const select = (linkId: string | null) =>
    act(() => store.select(linkId === null ? null : uid(linkId)));
  const key = (init: Parameters<typeof fireEvent.keyDown>[1]) =>
    fireEvent.keyDown(tree(), init);
  const notices = () => query(document.body, ".anvil-notices").textContent;
  const openMenu = (linkId: string | null) => {
    fireEvent.contextMenu(
      linkId === null ? query(utils.container, ".anvil-row-root") : row(linkId),
      { clientX: 30, clientY: 40 },
    );
    return utils.getByRole("menu");
  };
  const choose = (menu: HTMLElement, name: string | RegExp) =>
    fireEvent.click(within(menu).getByRole("menuitem", { name }));
  return {
    ...utils,
    store,
    uid,
    row,
    tree,
    shape,
    select,
    key,
    notices,
    openMenu,
    choose,
  };
};

const dialogNamed = async (name: string) => {
  await act(() => Promise.resolve());
  return defined(
    document.querySelector<HTMLDialogElement>(`dialog[aria-label="${name}"]`),
    `the dialog ${name}`,
  );
};

const press = (dialog: HTMLElement, label: string) =>
  act(() => {
    fireEvent.click(
      defined(
        [...dialog.querySelectorAll("button")].find(
          (b) => b.textContent === label,
        ),
        `the ${label} button`,
      ),
    );
    return Promise.resolve();
  });

const mockClipboard = (works: boolean) => {
  const writeText = vi.fn((_text: string) =>
    works ? Promise.resolve() : Promise.reject(new Error("blocked")),
  );
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return writeText;
};

/** Gives `el` a 100 px tall box at the top of the page, so drops land by their pointer position. */
const giveBox = (el: HTMLElement) =>
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 100,
    right: 200,
    width: 200,
    height: 100,
    toJSON: doNothing,
  });

/** Fires a drag event at a pointer height; jsdom drops `clientY` from drag event options. */
const drag = (
  kind: "dragOver" | "drop",
  el: HTMLElement,
  transfer: ReturnType<typeof dataTransfer>,
  clientY?: number,
) => {
  const event = createEvent[kind](el, { dataTransfer: transfer });
  if (clientY !== undefined)
    Object.defineProperty(event, "clientY", { value: clientY });
  return fireEvent(el, event);
};

/** Fires a drag leave towards `to`; jsdom drops `relatedTarget` from drag event options. */
const leave = (el: HTMLElement, to: Element) => {
  const event = createEvent.dragLeave(el);
  Object.defineProperty(event, "relatedTarget", { value: to });
  fireEvent(el, event);
};

const dataTransfer = () => {
  const data = new Map<string, string>();
  return {
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    types: [] as string[],
    effectAllowed: "",
    dropEffect: "",
  };
};

describe("outline keyboard", () => {
  it("moves, nests and un-nests the selected item with Alt and the arrow keys", () => {
    const { select, key, shape, notices } = setup();
    select("notes");
    key({ key: "ArrowUp", altKey: true });
    expect(shape()).toBe("intro mood notes sleep(hours,quality)");
    key({ key: "ArrowDown", altKey: true });
    expect(shape()).toBe("intro mood sleep(hours,quality) notes");

    key({ key: "ArrowRight", altKey: true });
    expect(shape()).toBe("intro mood sleep(hours,quality,notes)");
    key({ key: "ArrowLeft", altKey: true });
    expect(shape()).toBe("intro mood sleep(hours,quality) notes");

    select("intro");
    key({ key: "ArrowRight", altKey: true });
    expect(notices()).toContain(
      "Can’t nest it: there is no item above it at this level.",
    );
    key({ key: "ArrowLeft", altKey: true });
    expect(notices()).toContain(
      "Can’t move it out: it is already at the top level.",
    );
    // A key Alt does nothing with leaves the document alone.
    key({ key: "x", altKey: true });
    expect(shape()).toBe("intro mood sleep(hours,quality) notes");
  });

  it("moves the selection and opens and closes groups with the arrow keys", () => {
    const { select, key, store, uid, row } = setup();
    const selected = () => store.getState().selection;

    key({ key: "ArrowRight" });
    expect(selected()).toBeNull();
    key({ key: "ArrowDown" });
    expect(selected()).toBe(uid("intro"));
    key({ key: "ArrowUp" });
    expect(selected()).toBeNull();

    select("sleep");
    key({ key: "ArrowRight" });
    expect(selected()).toBe(uid("hours"));
    key({ key: "ArrowLeft" });
    expect(selected()).toBe(uid("sleep"));
    key({ key: "ArrowLeft" });
    expect(row("sleep").getAttribute("aria-expanded")).toBe("false");
    key({ key: "ArrowRight" });
    expect(row("sleep").getAttribute("aria-expanded")).toBe("true");
    expect(selected()).toBe(uid("sleep"));

    select("mood");
    key({ key: "ArrowRight" });
    key({ key: "ArrowLeft" });
    expect(selected()).toBe(uid("mood"));
    expect(key({ key: "q" })).toBe(true);
  });

  it("duplicates with ⌘D or Ctrl+D and ignores keys it has no command for", () => {
    const { select, key, shape } = setup();
    select("mood");
    key({ key: "d", metaKey: true });
    expect(shape()).toMatch(/^intro mood mood-copy sleep/);
    key({ key: "D", ctrlKey: true });
    expect(shape().split(" ")).toHaveLength(6);
    key({ key: "e", ctrlKey: true });
    key({ key: "x", shiftKey: true });
    expect(shape().split(" ")).toHaveLength(6);

    select(null);
    key({ key: "d", ctrlKey: true });
    key({ key: "Delete" });
    expect(shape().split(" ")).toHaveLength(6);
    expect(document.querySelector("dialog")).toBeNull();
  });

  it("opens the context menu for the selected row or the questionnaire", () => {
    const { select, key, getByRole, queryByRole } = setup();
    select("mood");
    key({ key: "ContextMenu" });
    expect(getByRole("menu", { name: "Actions for “Mood?”" })).toBeTruthy();
    fireEvent.keyDown(getByRole("menu"), { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();

    select(null);
    key({ key: "F10", shiftKey: true });
    expect(getByRole("menu", { name: "Questionnaire actions" })).toBeTruthy();
  });

  it("leaves keys on the row buttons to the buttons", () => {
    const { select, row, store, uid } = setup();
    select("sleep");
    fireEvent.keyDown(
      within(row("sleep")).getByRole("button", { name: "Collapse" }),
      { key: "ArrowDown" },
    );
    expect(store.getState().selection).toBe(uid("sleep"));
  });

  it("scrolls the selected row into view where the browser supports it", () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      value: scrollIntoView,
      configurable: true,
    });
    try {
      const { select } = setup();
      select("mood");
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });
});

describe("outline rows", () => {
  it("collapses and expands a group with its twisty", () => {
    const { row, queryByText } = setup();
    fireEvent.click(
      within(row("sleep")).getByRole("button", { name: "Collapse" }),
    );
    expect(row("sleep").getAttribute("aria-expanded")).toBe("false");
    expect(queryByText("Hours?")).toBeNull();
    fireEvent.click(
      within(row("sleep")).getByRole("button", { name: "Expand" }),
    );
    expect(queryByText("Hours?")).not.toBeNull();
  });

  it("duplicates and deletes from the row buttons", async () => {
    const { row, shape } = setup();
    fireEvent.click(
      within(row("mood")).getByRole("button", { name: "Duplicate" }),
    );
    expect(shape()).toMatch(/^intro mood mood-copy sleep/);
    fireEvent.click(
      within(row("notes")).getByRole("button", { name: "Delete" }),
    );
    await press(await dialogNamed("Delete “Notes”?"), "Delete");
    expect(shape()).not.toContain("notes");
  });

  it("labels rows without text by link ID or type, and items of unknown types", () => {
    const { container } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        name: "fallback",
        item: [
          { linkId: "", type: "boolean" },
          { linkId: "odd", type: "custom" as QuestionnaireItem["type"] },
        ],
      },
      { plugins: [] },
    );
    const texts = [...container.querySelectorAll(".anvil-row-item")].map((r) =>
      query(r, ".anvil-row-text"),
    );
    expect(texts.map((t) => t.textContent)).toEqual([
      "fallback",
      "Boolean",
      "odd",
    ]);
    expect(at(texts, 1).getAttribute("title")).toBeNull();
    expect(
      [...container.querySelectorAll(".anvil-row-icon[title]")].map((i) =>
        i.getAttribute("title"),
      ),
    ).toEqual(["Boolean", "custom"]);
  });

  it("keeps items with the same link ID apart", () => {
    const error = vi.spyOn(console, "error");
    const { container, store, getByRole } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "dup", type: "string", text: "First" },
        { linkId: "dup", type: "string", text: "Second" },
      ],
    });
    const rows = [
      ...container.querySelectorAll<HTMLElement>(".anvil-row-item[data-uid]"),
    ];
    expect(rows.map((r) => query(r, ".anvil-row-text").textContent)).toEqual([
      "First",
      "Second",
    ]);
    const [first, second] = store.getState().document.items;
    expect(rows.map((r) => r.dataset.uid)).toEqual([first?.uid, second?.uid]);

    fireEvent.click(at(rows, 1));
    expect(store.getState().selection).toBe(second?.uid);
    fireEvent.change(
      within(getByRole("main", { name: "Properties" })).getByLabelText(
        "Question",
      ),
      { target: { value: "Changed" } },
    );
    expect(
      toQuestionnaire(store.getState().document).item?.map((i) => i.text),
    ).toEqual(["First", "Changed"]);
    expect(
      container.querySelectorAll(".anvil-row-item[data-uid]"),
    ).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
  });

  it("uses a matching template's icon or the type icon", () => {
    const plugin = definePlugin({
      id: "marked",
      itemTemplates: [
        {
          id: "marked.star",
          label: "Star rating",
          create: ({ linkId }) => ({ linkId, type: "integer", text: "Stars" }),
          matches: (item) => item.text === "Stars",
        },
      ],
    });
    const { row } = setup(
      {
        resourceType: "Questionnaire",
        status: "draft",
        item: [{ linkId: "stars", type: "integer", text: "Stars" }],
      },
      { plugins: [...defaultPlugins, plugin] },
    );
    expect(query(row("stars"), ".anvil-row-icon").getAttribute("title")).toBe(
      "Star rating",
    );
  });

  it("says how to start in an empty questionnaire", () => {
    const { getByText, key, store } = setup({
      resourceType: "Questionnaire",
      status: "draft",
    });
    expect(getByText("No items yet. Use “Add item” to start.")).toBeTruthy();
    key({ key: "ArrowDown" });
    expect(store.getState().selection).toBeNull();
    expect(query(document.body, ".anvil-row-root").textContent).toContain(
      "Questionnaire",
    );
  });
});

describe("add item menu", () => {
  const extraPlugin = definePlugin({
    id: "extra",
    itemTemplates: [
      {
        id: "extra.plain",
        label: "Plain note",
        create: ({ linkId }) => ({ linkId, type: "display", text: "Note" }),
      },
    ],
  });

  it("opens, stays open for clicks and keys inside, and closes on Escape or a click outside", () => {
    const { getByRole, queryByRole } = setup(q, {
      plugins: [...defaultPlugins, extraPlugin],
    });
    const button = within(
      getByRole("navigation", { name: "Questionnaire outline" }),
    ).getByRole("button", { name: "Add item" });
    fireEvent.click(button);
    const menu = getByRole("menu");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(within(menu).getByText("Other")).toBeTruthy();
    fireEvent.mouseDown(
      within(menu).getByRole("menuitem", { name: "Plain note" }),
    );
    fireEvent.keyDown(document, { key: "a" });
    expect(queryByRole("menu")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryByRole("menu")).toBeNull();

    fireEvent.click(button);
    fireEvent.mouseDown(document.body);
    expect(queryByRole("menu")).toBeNull();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(queryByRole("menu")).toBeNull();
  });

  it("adds next to the selection: at the end, inside a group, or after an item", () => {
    const { getByRole, select, shape } = setup();
    const add = (label: string) => {
      fireEvent.click(
        within(
          getByRole("navigation", { name: "Questionnaire outline" }),
        ).getByRole("button", { name: "Add item" }),
      );
      fireEvent.click(
        within(getByRole("menu")).getByRole("menuitem", { name: label }),
      );
    };
    add("Group");
    expect(shape()).toMatch(/notes group-1$/);
    select("sleep");
    add("Display");
    expect(shape()).toMatch(/sleep\(hours,quality,display\S*\)/);
    select("hours");
    add("String");
    expect(shape()).toMatch(/sleep\(hours,question\S*,quality,/);
    select("mood");
    add("Boolean");
    expect(shape()).toMatch(/^intro mood question-2 sleep/);
  });
});

describe("outline context menu", () => {
  it("runs the item actions", () => {
    const { openMenu, choose, shape, getByRole, row, queryByText } = setup();
    choose(openMenu("quality"), /Move up/);
    expect(shape()).toBe("intro mood sleep(quality,hours) notes");
    choose(openMenu("notes"), /Nest in item above/);
    expect(shape()).toBe("intro mood sleep(quality,hours,notes)");
    choose(openMenu("notes"), /Move out of parent item/);
    expect(shape()).toBe("intro mood sleep(quality,hours) notes");
    choose(openMenu("mood"), /Duplicate/);
    expect(shape()).toMatch(/^intro mood mood-copy sleep/);

    choose(openMenu("sleep"), "Collapse");
    expect(row("sleep").getAttribute("aria-expanded")).toBe("false");
    expect(queryByText("Hours?")).toBeNull();
    choose(openMenu("sleep"), "Expand");
    expect(row("sleep").getAttribute("aria-expanded")).toBe("true");

    // Display items cannot hold others, so their menu has no "Add item inside".
    const displayMenu = openMenu("intro");
    expect(
      within(displayMenu).queryByRole("menuitem", { name: "Add item inside" }),
    ).toBeNull();
    choose(displayMenu, "Add item below");
    fireEvent.click(
      within(getByRole("menu", { name: "Add item below" })).getByRole(
        "menuitem",
        { name: "Integer" },
      ),
    );
    expect(shape()).toMatch(/^intro question\S* mood/);
  });

  it("copies an item as JSON and says when the clipboard is blocked", async () => {
    const { openMenu, choose, notices } = setup();
    const writeText = mockClipboard(true);
    const menuJSON = openMenu("hours");
    await act(() => {
      choose(menuJSON, "Copy as JSON");
      return Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(
      `${JSON.stringify({ linkId: "hours", text: "Hours?", type: "decimal" }, null, 2)}\n`,
    );
    expect(notices()).toContain("Copied “Hours?” as JSON");

    mockClipboard(false);
    const menuID = openMenu("hours");
    await act(() => {
      choose(menuID, "Copy link ID");
      return Promise.resolve();
    });
    expect(notices()).toContain("Could not copy to the clipboard");
  });

  it("runs the questionnaire actions", () => {
    const { openMenu, choose, getByRole, shape, queryByText } = setup();
    let menu = openMenu(null);
    expect(
      within(menu).getByRole("menuitem", { name: "Expand all" }),
    ).toHaveProperty("disabled", true);
    choose(menu, "Collapse all");
    expect(queryByText("Hours?")).toBeNull();
    menu = openMenu(null);
    choose(menu, "Expand all");
    expect(queryByText("Hours?")).not.toBeNull();

    choose(openMenu(null), "Add item at the end");
    fireEvent.click(
      within(getByRole("menu", { name: "Add item at the end" })).getByRole(
        "menuitem",
        { name: "Text" },
      ),
    );
    expect(shape()).toMatch(/notes question\S*$/);
  });

  it("offers templates without an icon under their own heading", () => {
    const plugin = definePlugin({
      id: "bare",
      itemTemplates: [
        {
          id: "bare.item",
          label: "Bare item",
          create: ({ linkId }) => ({ linkId, type: "string" }),
        },
      ],
    });
    const { openMenu, choose, getByRole, shape } = setup(q, {
      plugins: [...defaultPlugins, plugin],
    });
    choose(openMenu("sleep"), "Add item inside");
    const sub = getByRole("menu", { name: "Add item inside" });
    expect(within(sub).getByText("Other")).toBeTruthy();
    choose(sub, "Bare item");
    expect(shape()).toMatch(/sleep\(hours,quality,question\S*\)/);
  });

  it("has no actions for an item removed while its menu is open", () => {
    const { openMenu, store, uid } = setup();
    const menu = openMenu("mood");
    act(() =>
      store.update((d) => {
        removeItem(d, uid("mood"));
      }),
    );
    expect(within(menu).queryAllByRole("menuitem")).toHaveLength(0);
  });
});

describe("outline drag and drop", () => {
  const dragTo = (
    from: HTMLElement,
    to: HTMLElement,
    clientY: number,
    tree: HTMLElement,
  ) => {
    const transfer = dataTransfer();
    giveBox(to);
    fireEvent.dragStart(from, { dataTransfer: transfer });
    drag("dragOver", to, transfer, clientY);
    drag("drop", to, transfer, clientY);
    fireEvent.dragEnd(tree, { dataTransfer: transfer });
  };

  it("drops before, after, and inside items", () => {
    const { row, tree, shape } = setup();
    dragTo(row("mood"), row("sleep"), 50, tree());
    expect(shape()).toBe("intro sleep(hours,quality,mood) notes");
    dragTo(row("notes"), row("sleep"), 90, tree());
    expect(shape()).toBe("intro sleep(notes,hours,quality,mood)");
    dragTo(row("intro"), row("hours"), 90, tree());
    expect(shape()).toBe("sleep(notes,hours,intro,quality,mood)");
    dragTo(row("mood"), row("notes"), 10, tree());
    expect(shape()).toBe("sleep(mood,notes,hours,intro,quality)");
    // Display items take no children: the middle of one drops after it.
    dragTo(row("quality"), row("intro"), 50, tree());
    expect(shape()).toBe("sleep(mood,notes,hours,intro,quality)");
    dragTo(row("hours"), row("intro"), 50, tree());
    expect(shape()).toBe("sleep(mood,notes,intro,hours,quality)");
  });

  it("refuses to drop an item on itself or inside its own children", () => {
    const { row, shape } = setup();
    const transfer = dataTransfer();
    giveBox(row("hours"));
    fireEvent.dragStart(row("sleep"), { dataTransfer: transfer });
    expect(drag("dragOver", row("hours"), transfer)).toBe(true);
    drag("drop", row("hours"), transfer, 50);
    fireEvent.dragStart(row("mood"), { dataTransfer: transfer });
    drag("drop", row("mood"), transfer, 50);
    expect(shape()).toBe("intro mood sleep(hours,quality) notes");
  });

  it("shows where an item will land and clears it when the pointer leaves", () => {
    const { row, tree } = setup();
    const transfer = dataTransfer();
    giveBox(row("notes"));
    fireEvent.dragStart(row("mood"), { dataTransfer: transfer });
    expect(row("mood").classList).toContain("anvil-dragging");
    drag("dragOver", row("notes"), transfer, 10);
    drag("dragOver", row("notes"), transfer, 12);
    expect(row("notes").classList).toContain("anvil-drop-before");
    drag("dragOver", row("notes"), transfer, 50);
    expect(row("notes").classList).toContain("anvil-drop-inside");

    leave(row("notes"), query(row("notes"), ".anvil-row-text"));
    leave(row("intro"), document.body);
    expect(row("notes").classList).toContain("anvil-drop-inside");
    leave(row("notes"), document.body);
    expect(row("notes").classList).not.toContain("anvil-drop-inside");

    fireEvent.dragEnd(tree());
    expect(row("mood").classList).not.toContain("anvil-dragging");
  });
});

describe("item actions", () => {
  const items: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "a",
        type: "group",
        item: [
          { linkId: "a1", type: "string" },
          { linkId: "a2", type: "string" },
        ],
      },
      { linkId: "b", type: "string" },
    ],
  };
  const storeWith = () => {
    const store = createEditorStore(items);
    const uid = (linkId: string) => uidIn(store, linkId);
    return { store, uid };
  };

  it("selects the next item, else the previous one, else the parent after a delete", () => {
    const { store, uid } = storeWith();
    const a2 = uid("a2");
    editorActions.deleteItem(store, uid("a1"));
    expect(store.getState().selection).toBe(a2);
    const a = uid("a");
    editorActions.deleteItem(store, a2);
    expect(store.getState().selection).toBe(a);
    editorActions.deleteItem(store, uid("b"));
    expect(store.getState().selection).toBe(a);
    editorActions.deleteItem(store, a);
    expect(store.getState().selection).toBeNull();
    editorActions.deleteItem(store, "missing");
    expect(toQuestionnaire(store.getState().document).item).toBeUndefined();
  });

  it("adds at a given index or at the end of a parent", () => {
    const { store, uid } = storeWith();
    const template = {
      id: "t",
      label: "T",
      create: ({ linkId }: { linkId: string }) => ({
        linkId,
        type: "string" as const,
      }),
    };
    editorActions.addItem(store, template, { parentUid: uid("a"), index: 0 });
    editorActions.addItem(store, template, { parentUid: null });
    expect(shapeOf(toQuestionnaire(store.getState().document).item)).toEqual([
      "a(question-1,a1,a2)",
      "b",
      "question-2",
    ]);
    const before = store.getState().document;
    expect(() =>
      editorActions.addItem(store, template, { parentUid: "missing" }),
    ).toThrow("No item with uid missing");
    expect(store.getState().document).toBe(before);
  });
});

describe("delete confirmation", () => {
  it("names one nested item and several dependent conditions", async () => {
    const { select, key } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "g",
          type: "group",
          text: "Group",
          item: [{ linkId: "x", type: "boolean", text: "X?" }],
        },
        {
          linkId: "y",
          type: "string",
          text: "Y?",
          enableWhen: [
            { question: "x", operator: "=", answerBoolean: true },
            { question: "y", operator: "exists", answerBoolean: true },
          ],
        },
        {
          linkId: "z",
          type: "string",
          text: "Z?",
          enableWhen: [
            { question: "g", operator: "exists", answerBoolean: true },
            {
              operator: "exists",
              answerBoolean: true,
            } as unknown as NonNullable<QuestionnaireItem["enableWhen"]>[0],
          ],
        },
      ],
    });
    select("g");
    key({ key: "Delete" });
    const dialog = await dialogNamed("Delete “Group”?");
    expect(dialog.textContent).toContain(
      "The item nested in it is deleted too.",
    );
    expect(dialog.textContent).toContain(
      "2 conditions on other items depend on it and will stop working.",
    );
    await press(dialog, "Cancel");
  });

  it("names several nested items and a single dependent condition", async () => {
    const { select, key } = setup({
      ...q,
      item: [
        ...(q.item ?? []),
        {
          linkId: "later",
          type: "string",
          enableWhen: [
            { question: "hours", operator: "exists", answerBoolean: true },
          ],
        },
      ],
    });
    select("sleep");
    key({ key: "Delete" });
    const dialog = await dialogNamed("Delete “Sleep”?");
    expect(dialog.textContent).toContain(
      "The 2 items nested in it are deleted too.",
    );
    expect(dialog.textContent).toContain(
      "A condition on another item depends on it and will stop working.",
    );
    await press(dialog, "Cancel");
  });
});

describe("context menu", () => {
  const entries = (onSelect: () => void): MenuEntry[] => [
    { kind: "item", id: "alpha", label: "Alpha", onSelect },
    { kind: "heading", id: "h", label: "More things" },
    { id: "off", label: "Off", disabled: true },
    {
      id: "more",
      label: "More",
      submenu: [{ id: "inner", label: "Inner", onSelect }],
    },
    { kind: "separator", id: "s" },
    { id: "last", label: "Last" },
  ];
  const show = () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const utils = render(
      <ContextMenu
        x={10}
        y={10}
        label="Things"
        entries={entries(onSelect)}
        onClose={onClose}
      />,
    );
    const menu = utils.getByRole("menu", { name: "Things" });
    const item = (name: string): HTMLElement =>
      defined(
        utils.getAllByRole("menuitem").find((el) => el.textContent === name),
        `the menu item ${name}`,
      );
    return { ...utils, menu, item, onSelect, onClose };
  };

  it("moves the focus with Home and End and runs explicit items", () => {
    const { menu, item, onSelect, onClose } = show();
    fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(item("Last"));
    fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(item("Alpha"));
    fireEvent.keyDown(menu, { key: "ArrowRight" });
    fireEvent.keyDown(menu, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(item("Alpha"));
    fireEvent.click(item("Alpha"));
    expect(onClose).toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalled();
  });

  it("follows the pointer: hover opens submenus without taking the focus", () => {
    const { item, queryByRole, getByRole } = show();
    item("Alpha").focus();
    fireEvent.mouseEnter(item("Off"));
    expect(document.activeElement).toBe(item("Alpha"));
    fireEvent.mouseEnter(item("More"));
    expect(getByRole("menu", { name: "More" })).toBeTruthy();
    expect(document.activeElement).toBe(item("More"));
    fireEvent.mouseEnter(item("Last"));
    expect(queryByRole("menu", { name: "More" })).toBeNull();
  });

  it("goes back from a submenu with Escape and closes on Tab", () => {
    const { item, getByRole, queryByRole, onClose, menu } = show();
    fireEvent.click(item("More"));
    const sub = getByRole("menu", { name: "More" });
    expect(sub.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(sub, { key: "Escape" });
    expect(queryByRole("menu", { name: "More" })).toBeNull();
    expect(document.activeElement).toBe(item("More"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(menu, { key: "Tab" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores ArrowRight when no entry has the focus", () => {
    const { menu, queryByRole } = show();
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(menu, { key: "ArrowRight" });
    expect(queryByRole("menu", { name: "More" })).toBeNull();
  });

  it("keeps its own right-click and clicks inside, and closes on scrolling or resizing", () => {
    const { menu, item, onClose } = show();
    expect(fireEvent.contextMenu(menu)).toBe(false);
    fireEvent.mouseDown(item("Alpha"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.scroll(document);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent(window, new Event("resize"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("opens a submenu on the left when there is no room on the right", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 900,
      y: 0,
      top: 0,
      left: 900,
      bottom: 20,
      right: 1000,
      width: 100,
      height: 20,
      toJSON: doNothing,
    });
    const { item, getByRole } = show();
    fireEvent.click(item("More"));
    expect(getByRole("menu", { name: "More" }).style.left).toBe("800px");
  });
});
