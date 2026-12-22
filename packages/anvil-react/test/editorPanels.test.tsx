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
  type QuestionnaireItem,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  renderHook,
  within,
} from "@testing-library/react";
import {
  AnvilEditor,
  defaultPlugins,
  definePlugin,
  useEditor,
  useSelectedItem,
  useValidation,
  type AnvilEditorProps,
  type ItemFieldProps,
  type QuestionnaireFieldProps,
} from "../src";
import { defined } from "../src/assert";
import { ErrorBoundary } from "../src/ui/ErrorBoundary";
import { fieldMatchesFlash, type Flash } from "../src/ui/flash";
import { at, doNothing, query } from "./helpers";

afterEach(() => {
  // The clipboard mock is an own property that restoreAllMocks does not undo.
  Reflect.deleteProperty(navigator, "clipboard");
  cleanup();
  vi.restoreAllMocks();
});

const S = "http://example.org/s";

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Check-in",
  item: [
    { linkId: "mood", type: "string", text: "Mood?" },
    {
      linkId: "pick",
      type: "choice",
      text: "Pick",
      answerOption: [
        { valueCoding: { system: S, code: "a" } },
        { valueCoding: { system: S, code: "b" } },
        { valueCoding: { system: S, code: "c" } },
      ],
    },
    { linkId: "odd", type: "custom" as QuestionnaireItem["type"] },
    { linkId: "stars", type: "integer", text: "Stars" },
  ],
};

const setup = (
  questionnaire: Questionnaire = q,
  props: Partial<AnvilEditorProps> = {},
) => {
  const store = createEditorStore(questionnaire);
  const utils = render(<AnvilEditor store={store} {...props} />);
  const uid = (index: number) => at(store.getState().document.items, index).uid;
  const select = (index: number | null) =>
    act(() => store.select(index === null ? null : uid(index)));
  const inspector = () =>
    within(utils.getByRole("main", { name: "Properties" }));
  const notices = () => query(document.body, ".anvil-notices").textContent;
  const doc = () => toQuestionnaire(store.getState().document);
  return { ...utils, store, uid, select, inspector, notices, doc };
};

const mockClipboard = (works: boolean) => {
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: () =>
        works ? Promise.resolve() : Promise.reject(new Error("blocked")),
    },
    configurable: true,
  });
};

/** Gives `el` a 100 px tall box at the top of the page, so drops land by their pointer position. */
const giveBox = (el: Element) =>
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

describe("inspector", () => {
  const RootTitleButton = ({ update }: QuestionnaireFieldProps) => (
    <button
      type="button"
      onClick={() =>
        update((d) => {
          d.title = "Set by a field";
        })
      }
    >
      Set title
    </button>
  );
  const Note = ({ item }: ItemFieldProps) => <p>Note for {item.linkId}</p>;
  const plugin = definePlugin({
    id: "extra",
    sections: [
      {
        id: "extra",
        label: "Extra",
        target: "item",
        description: "Fields from the extra plugin",
      },
      { id: "extra.q", label: "Extra settings", target: "questionnaire" },
    ],
    itemFields: [
      { id: "extra.note", section: "extra", component: Note },
      { id: "extra.orphan", section: "nowhere", component: Note },
    ],
    questionnaireFields: [
      { id: "extra.title", section: "extra.q", component: RootTitleButton },
    ],
    itemTemplates: [
      {
        id: "extra.stars",
        label: "Star rating",
        create: ({ linkId }) => ({ linkId, type: "integer", text: "Stars" }),
        matches: (item) => item.text === "Stars",
      },
    ],
  });

  it("puts plugin fields in their sections, unknown sections under Other, and sorts by order", () => {
    const { select, container, inspector } = setup(q, {
      plugins: [...defaultPlugins, plugin],
    });
    select(0);
    const sections = [...container.querySelectorAll("[data-section]")].map(
      (s) => s.getAttribute("data-section"),
    );
    expect(sections.indexOf("__other")).toBeLessThan(sections.indexOf("extra"));
    expect(sections.at(-1)).toBe("extra");
    expect(inspector().getByText("Fields from the extra plugin")).toBeTruthy();

    const header = inspector().getByRole("button", { name: "Extra" });
    fireEvent.click(header);
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(inspector().queryByText("Fields from the extra plugin")).toBeNull();
    fireEvent.click(header);
    expect(inspector().getByText("Fields from the extra plugin")).toBeTruthy();
  });

  it("names the item by its template, its type, or the raw type", () => {
    const { select, container } = setup(q, {
      plugins: [...defaultPlugins, plugin],
    });
    const title = () =>
      query(container, ".anvil-inspector-title span").textContent;
    select(0);
    expect(title()).toBe("String");
    select(2);
    expect(title()).toBe("custom");
    select(3);
    expect(title()).toBe("Star rating");
  });

  it("duplicates from the header and lets questionnaire fields change the questionnaire", () => {
    const { select, inspector, doc } = setup(q, {
      plugins: [...defaultPlugins, plugin],
    });
    select(0);
    fireEvent.click(
      inspector().getByRole("button", { name: "Duplicate (⌘D)" }),
    );
    expect(doc().item?.map((i) => i.linkId)).toEqual([
      "mood",
      "mood-copy",
      "pick",
      "odd",
      "stars",
    ]);
    select(null);
    const section = inspector().getByRole("button", { name: "Extra settings" });
    fireEvent.click(inspector().getByRole("button", { name: "Set title" }));
    expect(doc().title).toBe("Set by a field");
    fireEvent.click(section);
    expect(inspector().queryByRole("button", { name: "Set title" })).toBeNull();
  });

  it("highlights the selected item's fields after undoing a move", () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      value: scrollIntoView,
      configurable: true,
    });
    try {
      const { select, store, getByRole, container, uid } = setup();
      select(0);
      fireEvent.keyDown(getByRole("tree"), { key: "ArrowDown", altKey: true });
      scrollIntoView.mockClear();
      act(() => store.undo());
      expect(container.querySelector(".anvil-flash")).not.toBeNull();
      expect(scrollIntoView).toHaveBeenCalled();

      // An undone option change highlights that option; a text change the field that shows it.
      select(1);
      act(() =>
        store.updateItem(uid(1), (d) => {
          const coding = d.answerOption?.[1]?.valueCoding;
          if (coding) coding.code = "changed";
        }),
      );
      act(() => store.undo());
      const flashed = () =>
        [...container.querySelectorAll(".anvil-flash")].filter((el) =>
          el.closest(".anvil-inspector"),
        );
      expect(flashed().map((el) => el.getAttribute("data-flash-path"))).toEqual(
        [`${uid(1)}/answerOption[1]`],
      );
      act(() =>
        store.updateItem(uid(1), (d) => {
          d.text = "Pick one";
        }),
      );
      scrollIntoView.mockClear();
      act(() => store.undo());
      expect(flashed().length).toBeGreaterThan(0);
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });
});

describe("flash matching", () => {
  const flash = (elements: string[], extensionUrls: string[]): Flash => ({
    id: 1,
    uid: null,
    elements,
    extensionUrls,
    paths: [],
    rows: [],
  });

  it("matches fields by extension URL, by element, and the generic extension list only for unclaimed URLs", () => {
    const claimed = new Set(["http://example.org/claimed"]);
    expect(
      fieldMatchesFlash(
        { extensionUrls: ["http://example.org/claimed"] },
        flash(["extension"], ["http://example.org/claimed"]),
        claimed,
      ),
    ).toBe(true);
    expect(
      fieldMatchesFlash({ elements: ["text"] }, flash(["text"], []), claimed),
    ).toBe(true);
    expect(
      fieldMatchesFlash({ elements: ["text"] }, flash(["prefix"], []), claimed),
    ).toBe(false);
    const generic = { elements: ["extension"] };
    expect(fieldMatchesFlash(generic, flash(["extension"], []), claimed)).toBe(
      true,
    );
    expect(
      fieldMatchesFlash(
        generic,
        flash(["extension"], ["http://example.org/claimed"]),
        claimed,
      ),
    ).toBe(false);
    expect(
      fieldMatchesFlash(
        generic,
        flash(["extension"], ["http://example.org/other"]),
        claimed,
      ),
    ).toBe(true);
    expect(fieldMatchesFlash({}, flash(["text"], []), claimed)).toBe(false);
  });
});

describe("JSON panel", () => {
  const openJson = () => {
    const utils = setup();
    fireEvent.click(utils.getByRole("button", { name: "JSON" }));
    const editor = () =>
      utils.getByRole("textbox", {
        name: "Questionnaire JSON",
      }) as HTMLTextAreaElement;
    const type = (text: string) =>
      fireEvent.change(editor(), { target: { value: text } });
    const panel = () =>
      within(query(utils.container, ".anvil-json-panel") as HTMLElement);
    return { ...utils, editor, type, panel };
  };

  it("applies edited JSON and reports what cannot be applied", () => {
    const { type, panel, editor, doc, notices } = openJson();
    const original = editor().value;
    type(original);
    expect(panel().queryByRole("button", { name: "Apply" })).toBeNull();

    type("{ broken");
    fireEvent.click(panel().getByRole("button", { name: "Apply" }));
    expect(query(document.body, ".anvil-issue-messages").textContent).not.toBe(
      "",
    );
    type(JSON.stringify({ resourceType: "Patient" }));
    fireEvent.click(panel().getByRole("button", { name: "Apply" }));
    expect(
      panel().getByText(
        'Questionnaire has resourceType "Patient", expected "Questionnaire"',
      ),
    ).toBeTruthy();
    type(
      JSON.stringify({
        resourceType: "Bundle",
        type: "collection",
        entry: [{ resource: q }, { resource: q }],
      }),
    );
    expect(document.querySelector(".anvil-issue-messages")).toBeNull();
    fireEvent.click(panel().getByRole("button", { name: "Apply" }));
    expect(
      panel().getByText(
        "Paste a single Questionnaire here; use Import for Bundles.",
      ),
    ).toBeTruthy();

    const before = doc();
    type(
      JSON.stringify({
        resourceType: "Bundle",
        type: "collection",
        entry: [{ resource: { ...q, title: "From a Bundle" } }],
      }),
    );
    fireEvent.click(panel().getByRole("button", { name: "Apply" }));
    expect(
      panel().getByText(
        "Paste a single Questionnaire here; use Import for Bundles.",
      ),
    ).toBeTruthy();
    expect(doc()).toEqual(before);

    fireEvent.click(panel().getByRole("button", { name: "Discard" }));
    expect(editor().value).toBe(original);

    type(JSON.stringify({ ...q, title: "Edited" }));
    fireEvent.click(panel().getByRole("button", { name: "Apply" }));
    expect(doc().title).toBe("Edited");
    expect(notices()).toContain("Applied JSON changes");
    expect(panel().queryByRole("button", { name: "Apply" })).toBeNull();
  });

  it("copies the JSON and says when that fails", async () => {
    const { panel, notices } = openJson();
    mockClipboard(true);
    await act(() => {
      fireEvent.click(panel().getByRole("button", { name: "Copy" }));
      return Promise.resolve();
    });
    expect(notices()).toContain("Copied JSON");
    mockClipboard(false);
    await act(() => {
      fireEvent.click(panel().getByRole("button", { name: "Copy" }));
      return Promise.resolve();
    });
    expect(notices()).toContain("Could not copy to the clipboard");
  });
});

describe("issues panel", () => {
  const issuesPlugin = definePlugin({
    id: "issues",
    validators: [
      ({ items, questionnaire }) => [
        ...items
          .filter((v) => v.item.text === "Mood?" || v.item.text === "Pick")
          .map((v) => ({
            severity: "warning" as const,
            code: "test.item",
            message: `Check ${v.item.text ?? ""}`,
            path: `${v.path}.text`,
            itemPath: v.itemPath,
            ...(v.item.text === "Mood?" ? { linkId: v.item.linkId } : {}),
          })),
        ...(questionnaire.name === "broken" ?
          [
            {
              severity: "error" as const,
              code: "test.root",
              message: "Root problem",
              path: "Questionnaire",
            },
          ]
        : []),
      ],
    ],
  });

  it("lists issues by place, selects their item and colours the badge by severity", () => {
    // Without the item of an unknown type, which the core rules report as an error.
    const valid = { ...q, item: q.item?.filter((i) => i.linkId !== "odd") };
    const { getByRole, store, uid } = setup(valid, {
      plugins: [...defaultPlugins, issuesPlugin],
    });
    fireEvent.click(getByRole("button", { name: /warning/ }));
    const tab = getByRole("tab", { name: /Issues/ });
    expect(query(tab, '[data-slot="badge"]').getAttribute("data-variant")).toBe(
      "warningLight",
    );
    const panel = within(getByRole("tabpanel"));
    fireEvent.click(panel.getByRole("button", { name: /Check Pick/ }));
    expect(store.getState().selection).toBe(uid(1));
    expect(
      panel.getByRole("button", { name: /Check Pick/ }).textContent,
    ).toContain("Questionnaire.item[1].text");
    fireEvent.click(panel.getByRole("button", { name: /Check Mood/ }));
    expect(store.getState().selection).toBe(uid(0));
    // The location and the code stay separate words in the text.
    expect(
      query(
        panel.getByRole("button", { name: /Check Mood/ }),
        ".anvil-issue-where",
      ).textContent,
    ).toBe("mood test.item");

    act(() =>
      store.updateRoot((d) => {
        d.name = "broken";
      }),
    );
    expect(query(tab, '[data-slot="badge"]').getAttribute("data-variant")).toBe(
      "destructiveLight",
    );
    const root = panel.getByRole("button", { name: /Root problem/ });
    expect(root.textContent).toContain("Questionnaire");
    fireEvent.click(root);
    expect(store.getState().selection).toBeNull();
  });
});

describe("reorder handles", () => {
  const dragEvent = (
    kind: "dragOver" | "drop",
    el: Element,
    dataTransfer: object,
    clientY: number,
  ) => {
    const event = createEvent[kind](el, { dataTransfer });
    Object.defineProperty(event, "clientY", { value: clientY });
    fireEvent(el, event);
  };

  it("shows where a dragged option lands and drops it in the lower half of a row", () => {
    const { select, getByRole, doc } = setup();
    select(1);
    const handle = getByRole("button", { name: "Move option 3" });
    const rows = [...defined(handle.closest("ol"), "the list").children];
    const first = at(rows, 0);
    giveBox(first);
    const setDragImage = vi.fn();
    const dataTransfer = {
      setData: doNothing,
      getData: () => "",
      setDragImage,
      types: [] as string[],
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(handle, { dataTransfer });
    expect(setDragImage).toHaveBeenCalled();
    dragEvent("dragOver", first, dataTransfer, 80);
    dragEvent("dragOver", first, dataTransfer, 90);
    expect(first.classList).toContain("anvil-sort-after");
    dragEvent("dragOver", first, dataTransfer, 10);
    expect(first.classList).toContain("anvil-sort-before");
    dragEvent("drop", first, dataTransfer, 80);
    expect(
      doc().item?.[1]?.answerOption?.map((o) => o.valueCoding?.code),
    ).toEqual(["a", "c", "b"]);
  });

  it("drags without a custom drag image where the browser has none", () => {
    const { select, getByRole, doc } = setup();
    select(1);
    const handle = getByRole("button", { name: "Move option 1" });
    const rows = [...defined(handle.closest("ol"), "the list").children];
    const last = at(rows, 2);
    giveBox(last);
    const dataTransfer = {
      setData: doNothing,
      getData: () => "",
      types: [] as string[],
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(handle, { dataTransfer });
    dragEvent("drop", last, dataTransfer, 90);
    expect(
      doc().item?.[1]?.answerOption?.map((o) => o.valueCoding?.code),
    ).toEqual(["b", "c", "a"]);

    // The upper half of a row drops before it.
    const third = getByRole("button", { name: "Move option 3" });
    const first = at([...defined(third.closest("ol"), "the list").children], 0);
    giveBox(first);
    fireEvent.dragStart(third, { dataTransfer });
    dragEvent("drop", first, dataTransfer, 10);
    expect(
      doc().item?.[1]?.answerOption?.map((o) => o.valueCoding?.code),
    ).toEqual(["a", "b", "c"]);
  });
});

describe("error boundaries", () => {
  it("retries a crashed part on request", () => {
    vi.spyOn(console, "error").mockImplementation(doNothing);
    let broken = true;
    const Fragile = () => {
      if (broken) throw new Error("Broken part");
      return <p>Working part</p>;
    };
    const { getByRole, getByText } = render(
      <ErrorBoundary
        name="part"
        fallback={(error, retry) => (
          <button type="button" onClick={retry}>
            Retry after {error.message}
          </button>
        )}
      >
        <Fragile />
      </ErrorBoundary>,
    );
    broken = false;
    fireEvent.click(getByRole("button", { name: "Retry after Broken part" }));
    expect(getByText("Working part")).toBeTruthy();
  });

  it("offers to undo the change that broke a pane", () => {
    vi.spyOn(console, "error").mockImplementation(doNothing);
    const fragile = definePlugin({
      id: "fragile",
      itemFields: [
        {
          id: "fragile.field",
          section: "general",
          appliesTo: (item) => {
            if (item.text === "boom") throw new Error("Cannot show boom");
            return false;
          },
          component: () => null,
        },
      ],
    });
    const { select, store, uid, getByRole, doc } = setup(q, {
      plugins: [...defaultPlugins, fragile],
    });
    select(0);
    act(() =>
      store.updateItem(uid(0), (d) => {
        d.text = "boom";
      }),
    );
    const alert = getByRole("alert");
    expect(alert.textContent).toContain("The inspector could not be shown.");
    fireEvent.click(
      within(alert).getByRole("button", { name: "Undo last change" }),
    );
    expect(doc().item?.[0]?.text).toBe("Mood?");
    expect(getByRole("main", { name: "Properties" })).toBeTruthy();
  });
});

describe("editor hooks", () => {
  it("fail outside the editor", () => {
    vi.spyOn(console, "error").mockImplementation(doNothing);
    expect(() => renderHook(() => useEditor())).toThrow(
      "useEditor must be used inside <AnvilEditor>",
    );
    expect(() => renderHook(() => useValidation())).toThrow(
      "useValidation must be used inside <AnvilEditor>",
    );
  });

  it("give host components the selected item", () => {
    const Selected = () => {
      const item = useSelectedItem();
      return (
        <output aria-label="Selected">
          {item?.data.linkId ?? "questionnaire"}
        </output>
      );
    };
    const { select, getByLabelText } = setup(q, {
      toolbar: { end: <Selected /> },
    });
    expect(getByLabelText("Selected").textContent).toBe("questionnaire");
    select(1);
    expect(getByLabelText("Selected").textContent).toBe("pick");
  });
});
