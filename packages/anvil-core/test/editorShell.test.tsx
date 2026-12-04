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
import { useState } from "react";
import {
  AnvilEditor,
  createEditorStore,
  definePlugin,
  toQuestionnaire,
  useEditor,
  type AnvilEditorProps,
  type Questionnaire,
} from "../src";
import { defined } from "../src/assert";
import { at, query } from "./helpers";

afterEach(() => {
  // The clipboard mock is an own property that restoreAllMocks does not undo.
  Reflect.deleteProperty(navigator, "clipboard");
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
});

const HIDDEN = "http://hl7.org/fhir/StructureDefinition/questionnaire-hidden";

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Check-in",
  item: [
    { linkId: "mood", type: "string", text: "Mood?" },
    { linkId: "sleep", type: "decimal", text: "Sleep?" },
  ],
};

/** Raises the errors and warnings a questionnaire's name asks for, e.g. `e2w1`. */
const issuesPlugin = definePlugin({
  id: "issues",
  validators: [
    ({ questionnaire }) => {
      const match = /^e(\d)w(\d)$/.exec(questionnaire.name ?? "");
      const [errors, warnings] = [Number(match?.[1]), Number(match?.[2])];
      return [
        ...Array.from({ length: errors || 0 }, (_, i) => ({
          severity: "error" as const,
          code: "test.error",
          message: `Error ${i + 1}`,
          path: "Questionnaire",
        })),
        ...Array.from({ length: warnings || 0 }, (_, i) => ({
          severity: "warning" as const,
          code: "test.warning",
          message: `Warning ${i + 1}`,
          path: "Questionnaire",
        })),
      ];
    },
  ],
});

const setup = (
  questionnaire: Questionnaire = q,
  props: Partial<AnvilEditorProps> = {},
) => {
  const store = createEditorStore(questionnaire);
  const utils = render(<AnvilEditor store={store} {...props} />);
  const button = (name: string | RegExp) => utils.getByRole("button", { name });
  const notices = () => query(document.body, ".anvil-notices").textContent;
  const doc = () => toQuestionnaire(store.getState().document);
  const root = () => query(utils.container, ".anvil-editor") as HTMLElement;
  return { ...utils, store, button, notices, doc, root };
};

/** The open dialog with this name. jsdom has no `showModal`, so dialogs are found directly. */
const dialogNamed = async (name: string) => {
  await act(() => Promise.resolve());
  return defined(
    document.querySelector<HTMLDialogElement>(`dialog[aria-label="${name}"]`),
    `the dialog ${name}`,
  );
};

const buttonIn = (dialog: HTMLElement, label: string) =>
  defined(
    [...dialog.querySelectorAll("button")].find(
      (b) => b.textContent === label || b.getAttribute("aria-label") === label,
    ),
    `the ${label} button`,
  );

const settle = () => act(() => Promise.resolve());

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

const rename = (store: ReturnType<typeof createEditorStore>, title: string) =>
  act(() =>
    store.updateRoot(
      (d) => {
        d.title = title;
      },
      { label: `Renamed to ${title}` },
    ),
  );

describe("editor setup", () => {
  it("opens what was saved under the persist key, else the initial questionnaire, else an empty one", () => {
    window.localStorage.setItem(
      "saved",
      JSON.stringify({ ...q, title: "Saved one" }),
    );
    const saved = render(
      <AnvilEditor persistKey="saved" initialQuestionnaire={q} />,
    );
    expect(query(saved.container, ".anvil-doc-title").textContent).toBe(
      "Saved one",
    );
    saved.unmount();

    const initial = render(<AnvilEditor initialQuestionnaire={q} />);
    expect(query(initial.container, ".anvil-doc-title").textContent).toBe(
      "Check-in",
    );
    initial.unmount();

    const empty = render(<AnvilEditor brand={<span>Acme</span>} />);
    expect(query(empty.container, ".anvil-doc-title").textContent).toBe(
      "Untitled questionnaire",
    );
    expect(query(empty.container, ".anvil-brand").textContent).toBe("Acme");
    empty.unmount();

    const untitled = render(
      <AnvilEditor
        initialQuestionnaire={{
          resourceType: "Questionnaire",
          status: "draft",
        }}
      />,
    );
    expect(query(untitled.container, ".anvil-doc-title").textContent).toBe(
      "Untitled",
    );
  });

  it("can leave out the default plugins", () => {
    const { button, root } = setup(q, { includeDefaultPlugins: false });
    fireEvent.click(
      within(query(root(), ".anvil-outline") as HTMLElement).getByRole(
        "button",
        { name: "Add item" },
      ),
    );
    expect(document.querySelector(".anvil-menu [role=menuitem]")).toBeNull();
    expect(button("Valid")).toBeTruthy();
  });

  it("saves changes under the persist key shortly after they happen", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store } = setup(q, { persistKey: "draft" });
    rename(store, "Later");
    expect(window.localStorage.getItem("draft")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(
      (
        JSON.parse(
          defined(window.localStorage.getItem("draft"), "the draft"),
        ) as Questionnaire
      ).title,
    ).toBe("Later");
  });
});

describe("notices", () => {
  it("disappear after a while", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store, notices } = setup();
    rename(store, "Changed");
    act(() => store.undo());
    expect(notices()).toContain("Undid: Renamed to Changed");
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(notices()).toBe("");
  });

  it("offer to redo an undo and to undo a redo", () => {
    const { store, notices, doc, root } = setup();
    rename(store, "Changed");
    act(() => store.undo());
    fireEvent.click(
      within(root().parentElement ?? root()).getByRole("button", {
        name: "Redo",
      }),
    );
    expect(doc().title).toBe("Changed");
    act(() => store.undo());
    act(() => store.redo());
    expect(notices()).toContain("Redid: Renamed to Changed");
    fireEvent.click(
      within(query(document.body, ".anvil-notices") as HTMLElement).getByRole(
        "button",
        { name: "Undo" },
      ),
    );
    expect(doc().title).toBe("Check-in");
  });

  it("describe an unlabelled change by the extension it touched", () => {
    const { store, notices } = setup();
    const uid = at(store.getState().document.items, 0).uid;
    act(() =>
      store.updateItem(uid, (d) => {
        d.extension = [{ url: HIDDEN, valueBoolean: true }];
      }),
    );
    act(() => store.undo());
    expect(notices()).toMatch(/Undid: .*hidden/i);
  });
});

describe("undo and redo shortcuts", () => {
  const ToolbarFields = () => (
    <>
      <textarea aria-label="Notes field" />
      <input aria-label="Check field" type="checkbox" />
      <div
        aria-label="Rich field"
        contentEditable
        suppressContentEditableWarning
      />
    </>
  );

  it("apply in the editor but not in text fields or outside it", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const { store, doc, getByLabelText, getByRole } = setup(q, {
        toolbarActions: <ToolbarFields />,
      });
      rename(store, "One");
      rename(store, "Two");
      const tree = getByRole("tree");

      fireEvent.keyDown(tree, { key: "z", ctrlKey: true });
      expect(doc().title).toBe("One");
      fireEvent.keyDown(tree, { key: "z", ctrlKey: true, shiftKey: true });
      expect(doc().title).toBe("Two");
      fireEvent.keyDown(window, { key: "z", metaKey: true });
      expect(doc().title).toBe("One");
      fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
      expect(doc().title).toBe("Two");

      // Not handled: other keys, Alt, no modifier, text entry, or focus outside the editor.
      fireEvent.keyDown(tree, { key: "k", ctrlKey: true });
      fireEvent.keyDown(tree, { key: "z", ctrlKey: true, altKey: true });
      fireEvent.keyDown(tree, { key: "z" });
      fireEvent.keyDown(getByLabelText("Notes field"), {
        key: "z",
        ctrlKey: true,
      });
      const rich = getByLabelText("Rich field");
      Object.defineProperty(rich, "isContentEditable", { value: true });
      fireEvent.keyDown(rich, { key: "z", ctrlKey: true });
      fireEvent.keyDown(outside, { key: "z", ctrlKey: true });
      expect(doc().title).toBe("Two");
      // A checkbox is not a text field.
      fireEvent.keyDown(getByLabelText("Check field"), {
        key: "z",
        ctrlKey: true,
      });
      expect(doc().title).toBe("One");
    } finally {
      outside.remove();
    }
  });
});

describe("toolbar", () => {
  it("starts a new questionnaire after asking when the current one has items", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { button, doc } = setup();
    fireEvent.click(button("New"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(doc().item).toHaveLength(2);
    confirm.mockReturnValue(true);
    fireEvent.click(button("New"));
    expect(doc().item).toBeUndefined();
    fireEvent.click(button("New"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("downloads the questionnaire, asking first when it has errors", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const createObjectURL = vi.fn((_blob: Blob) => "blob:questionnaire");
    const revokeObjectURL = vi.fn();
    const original = {
      createObjectURL: Object.getOwnPropertyDescriptor(URL, "createObjectURL"),
      revokeObjectURL: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL"),
    };
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    onTestFinished(() => {
      for (const [name, descriptor] of Object.entries(original)) {
        if (descriptor) Object.defineProperty(URL, name, descriptor);
        else Reflect.deleteProperty(URL, name);
      }
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toMatch(/\.json$/);
        expect(this.href).toBe("blob:questionnaire");
      });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { button, store } = setup(
      { ...q, name: "e1w0" },
      {
        plugins: [issuesPlugin],
      },
    );
    fireEvent.click(button("Download"));
    expect(confirm).toHaveBeenCalledWith(
      "This questionnaire has 1 validation error. Download anyway?",
    );
    act(() =>
      store.updateRoot((d) => {
        d.name = "e2w0";
      }),
    );
    fireEvent.click(button("Download"));
    expect(confirm).toHaveBeenLastCalledWith(
      "This questionnaire has 2 validation errors. Download anyway?",
    );
    expect(click).not.toHaveBeenCalled();
    act(() =>
      store.updateRoot((d) => {
        d.name = "e0w0";
      }),
    );
    fireEvent.click(button("Download"));
    expect(click).toHaveBeenCalledTimes(1);
    expect(at(createObjectURL.mock.calls, 0)[0].type).toBe(
      "application/fhir+json",
    );
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:questionnaire");
  });

  it("copies the questionnaire JSON and says when that fails", async () => {
    const writeText = mockClipboard(true);
    const { button, notices } = setup();
    await act(() => {
      fireEvent.click(button("Copy JSON"));
      return Promise.resolve();
    });
    expect(JSON.parse(at(writeText.mock.calls, 0)[0])).toMatchObject({
      title: "Check-in",
    });
    expect(notices()).toContain("Copied the questionnaire JSON");
    mockClipboard(false);
    await act(() => {
      fireEvent.click(button("Copy JSON"));
      return Promise.resolve();
    });
    expect(notices()).toContain("Could not copy to the clipboard");
  });

  // The core rules add one warning of their own to this questionnaire.
  it("counts errors and warnings in the status button", () => {
    const { store, getByRole } = setup(
      { ...q, name: "e1w0" },
      {
        plugins: [issuesPlugin],
      },
    );
    const status = () => getByRole("button", { name: /Valid|error|warning/ });
    expect(status().textContent).toBe("1 error · 1 warning");
    expect(status().classList).toContain("anvil-sev-error");
    const setName = (name: string) =>
      act(() =>
        store.updateRoot((d) => {
          d.name = name;
        }),
      );
    setName("e2w1");
    expect(status().textContent).toBe("2 errors · 2 warnings");
    setName("e0w0");
    expect(status().textContent).toBe("1 warning");
    expect(status().classList).toContain("anvil-sev-warning");
    fireEvent.click(status());
    expect(status().getAttribute("title")).toBe("Hide the issues");
  });

  it("switches the side panel tab from the panel's own tabs", () => {
    const { button, getByRole } = setup();
    fireEvent.click(button("Preview"));
    fireEvent.click(getByRole("tab", { name: "JSON" }));
    expect(button("JSON").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("importing", () => {
  const bundle = {
    resourceType: "Bundle",
    type: "collection",
    entry: [
      { resource: { ...q, title: "Titled" } },
      {
        resource: {
          resourceType: "Questionnaire",
          status: "draft",
          name: "named",
          url: "http://example.org/q",
          version: "2",
        },
      },
      {
        resource: {
          resourceType: "Questionnaire",
          status: "draft",
          id: "ided",
        },
      },
      { resource: { resourceType: "Questionnaire", status: "draft" } },
    ],
  };

  const paste = async (
    utils: ReturnType<typeof setup>,
    text: string,
  ): Promise<HTMLDialogElement> => {
    fireEvent.click(utils.button("Paste"));
    const dialog = await dialogNamed("Paste Questionnaire JSON");
    fireEvent.change(within(dialog).getByLabelText("Questionnaire JSON"), {
      target: { value: text },
    });
    fireEvent.click(buttonIn(dialog, "Import"));
    return dialog;
  };

  it("reports invalid pasted JSON in the dialog and imports a valid questionnaire", async () => {
    const utils = setup();
    const dialog = await paste(utils, "{ not json");
    expect(query(dialog, ".anvil-dialog-error").textContent).not.toBe("");
    expect(utils.notices()).toContain("Could not import pasted JSON");
    // Typing again clears the error; Cancel closes the dialog.
    fireEvent.change(within(dialog).getByLabelText("Questionnaire JSON"), {
      target: { value: "{}" },
    });
    expect(dialog.querySelector(".anvil-dialog-error")).toBeNull();
    fireEvent.click(buttonIn(dialog, "Cancel"));
    expect(document.querySelector("dialog")).toBeNull();

    await paste(utils, JSON.stringify({ ...q, title: "Pasted", item: [] }));
    expect(document.querySelector("dialog")).toBeNull();
    expect(utils.doc().title).toBe("Pasted");
    expect(utils.notices()).toContain("Imported pasted JSON");
  });

  it("asks which questionnaire of a Bundle to open", async () => {
    const utils = setup();
    const choose = async (label: string) => {
      await paste(utils, JSON.stringify(bundle));
      const dialog = await dialogNamed("Choose a Questionnaire");
      expect(dialog.textContent).toContain(
        "The Bundle contains 4 Questionnaires.",
      );
      fireEvent.click(
        defined(
          [...dialog.querySelectorAll<HTMLButtonElement>(".anvil-choice")].find(
            (b) => query(b, "strong").textContent === label,
          ),
          `the choice ${label}`,
        ),
      );
    };
    const choices = async () => {
      await paste(utils, JSON.stringify(bundle));
      const dialog = await dialogNamed("Choose a Questionnaire");
      const texts = [...dialog.querySelectorAll(".anvil-choice")].map(
        (b) => b.textContent,
      );
      fireEvent.click(buttonIn(dialog, "Close"));
      return texts;
    };
    expect(await choices()).toEqual([
      "Titled2 items",
      "namedhttp://example.org/q · 2 · 0 items",
      "Questionnaire 30 items",
      "Questionnaire 40 items",
    ]);
    expect(document.querySelector("dialog")).toBeNull();

    await choose("Titled");
    expect(utils.notices()).toContain("Imported Titled from the Bundle");
    await choose("named");
    expect(utils.notices()).toContain("Imported named from the Bundle");
    await choose("Questionnaire 3");
    expect(utils.doc().id).toBe("ided");
    expect(utils.notices()).toContain("Imported ided from the Bundle");
    await choose("Questionnaire 4");
    expect(utils.notices()).toContain("Imported questionnaire from the Bundle");
    expect(utils.store.getHistory().undo[0]?.label).toBe(
      "Imported a questionnaire from a Bundle",
    );
  });

  it("opens a chosen file", async () => {
    const { container, doc, button } = setup();
    const input = query(container, "input[type=file]") as HTMLInputElement;
    const click = vi.spyOn(input, "click").mockImplementation(() => undefined);
    fireEvent.click(button("Open"));
    expect(click).toHaveBeenCalled();
    const file = new File(
      [JSON.stringify({ ...q, title: "From file" })],
      "file.json",
    );
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
      await file.text();
    });
    await settle();
    expect(doc().title).toBe("From file");
    fireEvent.change(input, { target: { files: [] } });
    expect(doc().title).toBe("From file");
  });

  it("opens a dropped file and shows where to drop it", async () => {
    const { root, doc, container } = setup();
    const overlay = () => container.querySelector(".anvil-drop-overlay");
    fireEvent.dragOver(root(), { dataTransfer: { types: ["text/plain"] } });
    expect(overlay()).toBeNull();
    fireEvent.dragOver(root(), { dataTransfer: { types: ["Files"] } });
    expect(overlay()).not.toBeNull();
    const leave = (to: Element | null) => {
      const event = new Event("dragleave", { bubbles: true });
      Object.defineProperty(event, "relatedTarget", { value: to });
      fireEvent(root(), event);
    };
    leave(query(root(), ".anvil-toolbar"));
    expect(overlay()).not.toBeNull();
    leave(document.body);
    expect(overlay()).toBeNull();

    fireEvent.drop(root(), { dataTransfer: { types: ["text/plain"] } });
    fireEvent.drop(root(), { dataTransfer: { types: ["Files"], files: [] } });
    expect(doc().title).toBe("Check-in");
    const file = new File(
      [JSON.stringify({ ...q, title: "Dropped" })],
      "dropped.json",
    );
    await act(async () => {
      fireEvent.drop(root(), {
        dataTransfer: { types: ["Files"], files: [file] },
      });
      await file.text();
    });
    await settle();
    expect(doc().title).toBe("Dropped");
  });
});

describe("history menus", () => {
  const history = (utils: ReturnType<typeof setup>, kind: "Undo" | "Redo") =>
    defined(
      utils.getByRole("button", { name: new RegExp(`^${kind} \\(`) })
        .parentElement,
      "the history control",
    );

  it("lists the steps, moves through them with the keyboard and goes back to one", () => {
    const utils = setup();
    for (let i = 1; i <= 17; i++) rename(utils.store, `T${i}`);
    const undo = history(utils, "Undo");
    const button = query(undo, "button") as HTMLElement;
    button.focus();
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    const menu = utils.getByRole("menu", { name: "Undo history" });
    const steps = within(menu).getAllByRole("menuitem");
    expect(steps).toHaveLength(15);
    expect(menu.textContent).toContain("2 older not shown");
    expect(menu.textContent).toContain(
      "Click a step to undo it and everything above",
    );
    expect(document.activeElement).toBe(at(steps, 0));
    fireEvent.keyDown(undo, { key: "ArrowUp" });
    expect(document.activeElement).toBe(at(steps, 14));
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    expect(document.activeElement).toBe(at(steps, 0));
    fireEvent.keyDown(undo, { key: "End" });
    expect(document.activeElement).toBe(at(steps, 14));
    fireEvent.keyDown(undo, { key: "Home" });
    expect(document.activeElement).toBe(at(steps, 0));
    fireEvent.keyDown(undo, { key: "x" });
    expect(document.activeElement).toBe(at(steps, 0));

    // Focus moving within the control keeps it open; leaving closes it.
    fireEvent.focusOut(at(steps, 0), { relatedTarget: at(steps, 1) });
    expect(utils.queryByRole("menu", { name: "Undo history" })).not.toBeNull();
    fireEvent.focusOut(at(steps, 0), { relatedTarget: document.body });
    expect(utils.queryByRole("menu", { name: "Undo history" })).toBeNull();

    fireEvent.mouseEnter(undo);
    fireEvent.click(
      at(
        within(utils.getByRole("menu", { name: "Undo history" })).getAllByRole(
          "menuitem",
        ),
        1,
      ),
    );
    expect(utils.doc().title).toBe("T15");

    const redo = history(utils, "Redo");
    fireEvent.mouseEnter(redo);
    const redoMenu = utils.getByRole("menu", { name: "Redo history" });
    expect(redoMenu.textContent).toContain(
      "Click a step to redo it and everything above",
    );
    expect(redoMenu.textContent).not.toContain("older not shown");
    fireEvent.click(at(within(redoMenu).getAllByRole("menuitem"), 0));
    expect(utils.doc().title).toBe("T16");
    fireEvent.mouseLeave(redo);
    expect(utils.queryByRole("menu", { name: "Redo history" })).toBeNull();
    fireEvent.click(query(redo, "button"));
    expect(utils.doc().title).toBe("T17");
  });
});

describe("confirmation dialog", () => {
  const Ask = () => {
    const { confirm } = useEditor();
    const [answer, setAnswer] = useState("none");
    return (
      <button
        type="button"
        onClick={() => {
          void confirm({ title: "Proceed?" }).then((ok) =>
            setAnswer(String(ok)),
          );
        }}
      >
        Ask {answer}
      </button>
    );
  };

  it("uses plain wording by default and answers no when closed", async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      value: showModal,
      configurable: true,
    });
    try {
      const { getByRole } = setup(q, { toolbarActions: <Ask /> });
      fireEvent.click(getByRole("button", { name: /^Ask/ }));
      let dialog = getByRole("dialog", { name: "Proceed?" });
      expect(showModal).toHaveBeenCalled();
      expect(dialog.querySelector(".anvil-confirm-message")).toBeNull();
      const ok = buttonIn(dialog, "OK");
      expect(ok.className).not.toContain("anvil-btn-destructive");
      expect(document.activeElement).toBe(ok);
      fireEvent.click(ok);
      await settle();
      expect(getByRole("button", { name: /^Ask/ }).textContent).toBe(
        "Ask true",
      );

      fireEvent.click(getByRole("button", { name: /^Ask/ }));
      dialog = getByRole("dialog", { name: "Proceed?" });
      fireEvent.click(buttonIn(dialog, "Close"));
      await settle();
      expect(getByRole("button", { name: /^Ask/ }).textContent).toBe(
        "Ask false",
      );
    } finally {
      Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
    }
  });
});
