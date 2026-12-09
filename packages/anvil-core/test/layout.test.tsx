//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import {
  AnvilEditor,
  createEditorStore,
  toQuestionnaire,
  type Questionnaire,
} from "../src";
import { defined } from "../src/assert";
import { at, query } from "./helpers";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  item: [
    {
      linkId: "sleep",
      type: "group",
      text: "Sleep",
      item: [
        { linkId: "slept-well", type: "boolean", text: "Slept well?" },
        { linkId: "hours", type: "decimal", text: "Hours?" },
      ],
    },
    { linkId: "no-text", type: "string" },
    {
      linkId: "why",
      type: "string",
      text: "Why?",
      enableWhen: [
        { question: "slept-well", operator: "=", answerBoolean: false },
      ],
    },
  ],
};

describe("outline", () => {
  it("shows item text, not link IDs, and falls back to the link ID without text", () => {
    const { getByRole } = render(<AnvilEditor store={createEditorStore(q)} />);
    const rows = within(getByRole("tree"))
      .getAllByRole("treeitem")
      .filter((r) => r.hasAttribute("data-uid"))
      .map((r) => query(r, ".anvil-row-text"));
    expect(rows.map((r) => r.textContent)).toEqual([
      "Sleep",
      "Slept well?",
      "Hours?",
      "no-text",
      "Why?",
    ]);
    expect(at(rows, 0).getAttribute("title")).toBe("Link ID: sleep");
  });
});

describe("side panel", () => {
  it("starts closed and opens on demand", () => {
    const { container, getByRole, queryByRole } = render(
      <AnvilEditor store={createEditorStore(q)} />,
    );
    expect(
      queryByRole("complementary", { name: "Preview, JSON and issues" }),
    ).toBeNull();
    expect(query(container, ".anvil-main").classList).toContain(
      "anvil-side-closed",
    );

    const preview = getByRole("button", { name: "Preview" });
    fireEvent.click(preview);
    expect(preview.getAttribute("aria-pressed")).toBe("true");
    expect(
      getByRole("tab", { name: "Preview" }).getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(preview);
    expect(
      queryByRole("complementary", { name: "Preview, JSON and issues" }),
    ).toBeNull();

    // The validation status opens the issues; the panel's own button closes it.
    fireEvent.click(getByRole("button", { name: /Valid|error|warning/ }));
    expect(
      getByRole("tab", { name: /Issues/ }).getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(getByRole("button", { name: "Close panel" }));
    expect(
      queryByRole("complementary", { name: "Preview, JSON and issues" }),
    ).toBeNull();
  });

  it("opens on the JSON from its own toolbar button", () => {
    const { getByRole, queryByRole } = render(
      <AnvilEditor store={createEditorStore(q)} />,
    );
    const json = getByRole("button", { name: "JSON" });
    fireEvent.click(json);
    expect(json.getAttribute("aria-pressed")).toBe("true");
    expect(
      getByRole("tab", { name: "JSON" }).getAttribute("aria-selected"),
    ).toBe("true");
    // Switching to the preview keeps the panel open; the JSON button is no longer pressed.
    fireEvent.click(getByRole("button", { name: "Preview" }));
    expect(json.getAttribute("aria-pressed")).toBe("false");
    expect(
      getByRole("tab", { name: "Preview" }).getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(getByRole("button", { name: "Preview" }));
    expect(
      queryByRole("complementary", { name: "Preview, JSON and issues" }),
    ).toBeNull();
  });

  it("remembers whether it was open", () => {
    const first = render(
      <AnvilEditor store={createEditorStore(q)} persistKey="t" />,
    );
    fireEvent.click(first.getByRole("button", { name: "Preview" }));
    first.unmount();
    const second = render(
      <AnvilEditor store={createEditorStore(q)} persistKey="t" />,
    );
    expect(
      second
        .getByRole("tab", { name: "Preview" })
        .getAttribute("aria-selected"),
    ).toBe("true");
  });
});

describe("deleting an item", () => {
  const linkIds = (store: ReturnType<typeof createEditorStore>) =>
    defined(toQuestionnaire(store.getState().document).item, "the items").map(
      (i) => i.linkId,
    );
  // jsdom cannot open a <dialog> (no showModal), so find it and its buttons directly.
  const dialogNamed = async (name: string) => {
    await act(() => Promise.resolve());
    const dialog = document.querySelector<HTMLDialogElement>(
      `dialog[aria-label="${name}"]`,
    );
    expect(dialog).not.toBeNull();
    return defined(dialog, `the dialog ${name}`);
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

  it("asks first and says what else goes", async () => {
    const store = createEditorStore(q);
    act(() => store.select(at(store.getState().document.items, 0).uid));
    const { getByRole } = render(<AnvilEditor store={store} />);

    fireEvent.click(
      within(getByRole("main", { name: "Properties" })).getByRole("button", {
        name: "Delete",
      }),
    );
    let dialog = await dialogNamed("Delete “Sleep”?");
    expect(dialog.textContent).toContain(
      "The 2 items nested in it are deleted too.",
    );
    expect(dialog.textContent).toContain(
      "A condition on another item depends on it and will stop working.",
    );
    await press(dialog, "Cancel");
    expect(document.querySelector("dialog")).toBeNull();
    expect(linkIds(store)).toEqual(["sleep", "no-text", "why"]);

    fireEvent.click(
      within(getByRole("main", { name: "Properties" })).getByRole("button", {
        name: "Delete",
      }),
    );
    dialog = await dialogNamed("Delete “Sleep”?");
    await press(dialog, "Delete");
    expect(linkIds(store)).toEqual(["no-text", "why"]);
  });

  it("asks before deleting with the keyboard in the outline", async () => {
    const store = createEditorStore(q);
    act(() => store.select(at(store.getState().document.items, 2).uid));
    const { getByRole } = render(<AnvilEditor store={store} />);
    fireEvent.keyDown(getByRole("tree"), { key: "Backspace" });
    const dialog = await dialogNamed("Delete “Why?”?");
    expect(query(dialog, ".anvil-confirm-message").textContent).toBe(
      "Undo (⌘Z) brings it back.",
    );
    expect(linkIds(store)).toEqual(["sleep", "no-text", "why"]);
    await press(dialog, "Delete");
    expect(linkIds(store)).toEqual(["sleep", "no-text"]);
  });
});

describe("item header", () => {
  it("has no move up / down buttons (items move by dragging in the outline)", () => {
    const store = createEditorStore(q);
    act(() => store.select(at(store.getState().document.items, 2).uid));
    const { getByRole } = render(<AnvilEditor store={store} />);
    const header = within(getByRole("main", { name: "Properties" }));
    expect(
      header.queryByRole("button", { name: /Move up|Move down/ }),
    ).toBeNull();
    expect(header.getByRole("button", { name: /Duplicate/ })).toBeTruthy();
  });
});

describe("type dropdown", () => {
  it("lists each type once by name, grouped like the Add item menu", () => {
    const store = createEditorStore(q);
    act(() => store.select(at(store.getState().document.items, 2).uid));
    const { getByLabelText } = render(<AnvilEditor store={store} />);
    const select = getByLabelText("Type") as HTMLSelectElement;
    const options = [...select.options].map((o) => o.textContent);
    expect(options).toContain("Boolean");
    expect(options).toContain("Date & time");
    expect(options.some((o) => o.includes("("))).toBe(false);
    expect(
      [...select.querySelectorAll("optgroup")].map((g) => g.label),
    ).toEqual([
      "Structure",
      "Text",
      "Choice",
      "Numbers",
      "Date & time",
      "Other",
    ]);
    expect(select.value).toBe("string");
  });
});
