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
  type EditorStore,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import {
  Toaster,
  toast,
} from "@schmiedmayerlab/grove-design-system/components/Toaster";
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
import {
  Activity,
  StrictMode,
  useLayoutEffect,
  useState,
  type ComponentProps,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { renderToString } from "react-dom/server";
import {
  AnvilEditor,
  defaultPlugins,
  Dialog,
  definePlugin,
  useEditor,
  type AnvilEditorProps,
} from "../src";
import { defined } from "../src/assert";
import { isAvailable } from "../src/ui/editorRoot";
import { at, noticeList, noticeText, query } from "./helpers";

afterEach(() => {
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
  const notices = noticeText;
  const doc = () => toQuestionnaire(store.getState().document);
  const root = () => query(utils.container, ".anvil-editor") as HTMLElement;
  return { ...utils, store, button, notices, doc, root };
};

const buttonIn = (dialog: HTMLElement, label: string) =>
  defined(
    [...dialog.querySelectorAll("button")].find(
      (b) => b.textContent === label || b.getAttribute("aria-label") === label,
    ),
    `the ${label} button`,
  );

const settle = () => act(() => Promise.resolve());

const router = { Link: (props: ComponentProps<"a">) => <a {...props} /> };
/** Dialogs start listening for outside clicks, and handle them, after timers. */
const afterTimers = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));
/** Clicks the dialog overlay the way a pointer does: down, up, then click. */
const clickOverlay = () => {
  const overlay = query(document.body, '[data-slot="dialog-overlay"]');
  fireEvent.pointerDown(overlay);
  fireEvent.pointerUp(overlay);
  fireEvent.click(overlay);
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
  it("shows Untitled for a questionnaire without a title or name", () => {
    const { container } = setup({
      resourceType: "Questionnaire",
      status: "draft",
    });
    expect(query(container, ".anvil-doc-title").textContent).toBe("Untitled");
  });

  it("runs without any plugins", () => {
    const { button, root } = setup(q, { plugins: [] });
    fireEvent.pointerDown(
      within(query(root(), ".anvil-outline") as HTMLElement).getByRole(
        "button",
        { name: "Add item" },
      ),
      { button: 0, ctrlKey: false },
    );
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByRole("menuitem")).toBeNull();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(button("Valid")).toBeTruthy();
  });
});

describe("notices", () => {
  it("disappear after a while", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { store, notices } = setup();
    rename(store, "Changed");
    act(() => store.undo());
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(notices()).toContain("Undid: Renamed to Changed");
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(notices()).toBe("");
  });

  it("offer to redo an undo and to undo a redo", async () => {
    const { store, notices, doc } = setup();
    rename(store, "Changed");
    act(() => store.undo());
    fireEvent.click(await screen.findByRole("button", { name: "Redo" }));
    expect(doc().title).toBe("Changed");
    act(() => store.undo());
    act(() => store.redo());
    await expect.poll(notices).toContain("Redid: Renamed to Changed");
    // The notice it replaced may still be leaving; the current one is not removed.
    fireEvent.click(
      within(
        query(
          noticeList(),
          '[data-sonner-toast][data-removed="false"]',
        ) as HTMLElement,
      ).getByRole("button", { name: "Undo" }),
    );
    expect(doc().title).toBe("Check-in");
  });

  it("run their action once", async () => {
    let runs = 0;
    const Save = () => {
      const { notify } = useEditor();
      return (
        <button
          type="button"
          onClick={() =>
            notify("info", "Saved", {
              action: { label: "Count", run: () => runs++ },
            })
          }
        >
          Save
        </button>
      );
    };
    setup(q, { toolbar: { end: <Save /> } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const count = await screen.findByRole("button", { name: "Count" });
    fireEvent.click(count);
    fireEvent.click(count);
    expect(runs).toBe(1);
  });

  it("leave a host notice with the same key alone on the next change", async () => {
    const Notify = ({
      message,
      noticeKey,
    }: {
      message: string;
      noticeKey: string;
    }) => {
      const { notify } = useEditor();
      return (
        <button
          type="button"
          onClick={() => notify("info", message, { key: noticeKey })}
        >
          {message}
        </button>
      );
    };
    const { store, notices } = setup(q, {
      toolbar: {
        end: (
          <>
            <Notify message="History saved" noticeKey="history" />
            <Notify message="Later" noticeKey="later" />
          </>
        ),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "History saved" }));
    await expect.poll(notices).toContain("History saved");
    rename(store, "Changed");
    // A later notice shows once the change has been handled.
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    await expect.poll(notices).toContain("Later");
    expect(
      [
        ...noticeList().querySelectorAll(
          '[data-sonner-toast][data-removed="false"]',
        ),
      ].map((notice) => notice.textContent),
    ).toEqual(["Later", "History saved"]);
  });

  it("offer no undo for a redo that the host changed again meanwhile", async () => {
    const store = createEditorStore(q);
    let edited = false;
    const onChange = (questionnaire: Questionnaire) => {
      if (questionnaire.title !== "Edited" || edited) return;
      edited = true;
      store.updateRoot(
        (d) => {
          d.title = "Host edit";
        },
        { label: "Host edit" },
      );
    };
    render(<AnvilEditor store={store} onChange={onChange} />);
    act(() =>
      store.updateRoot((d) => {
        d.title = "Edited";
      }),
    );
    edited = false;
    // The host's change above came with the first one; undo both, then redo the first.
    act(() => store.undo(2));
    act(() => store.select(at(store.getState().document.items, 0).uid));
    act(() => store.redo());
    expect(store.questionnaire().title).toBe("Host edit");
    const undo = await screen
      .findByRole("button", { name: "Undo" }, { timeout: 500 })
      .catch(() => undefined);
    if (undo) fireEvent.click(undo);
    expect(store.questionnaire().title).toBe("Host edit");
  });

  it("leave with the next change, which their action would undo", async () => {
    const { store, notices } = setup();
    rename(store, "Changed");
    act(() => store.undo());
    act(() => store.redo());
    await expect.poll(notices).toContain("Redid: Renamed to Changed");
    rename(store, "Changed again");
    await expect
      .poll(() =>
        noticeList().querySelector('[data-sonner-toast][data-removed="false"]'),
      )
      .toBeFalsy();
  });

  it("stay apart from the notices of a host's own toaster", async () => {
    const store = createEditorStore(q);
    render(
      <>
        <Toaster />
        <AnvilEditor store={store} />
      </>,
    );
    rename(store, "Changed");
    act(() => store.undo());
    act(() => {
      toast("Saved by the host");
    });
    const count = (text: string) =>
      document.body.textContent.split(text).length - 1;
    await expect.poll(() => count("Undid: Renamed to Changed")).toBe(1);
    await expect.poll(() => count("Saved by the host")).toBe(1);
    const lists = [...document.querySelectorAll("[data-sonner-toaster]")];
    expect(lists).toHaveLength(2);
    expect(
      lists.map((list) => [
        list.textContent.includes("Undid"),
        list.textContent.includes("Saved by the host"),
      ]),
    ).toEqual(
      expect.arrayContaining([
        [true, false],
        [false, true],
      ]),
    );
  });

  it("describe an unlabelled change by the extension it touched", async () => {
    const { store, notices } = setup();
    const uid = at(store.getState().document.items, 0).uid;
    act(() =>
      store.updateItem(uid, (d) => {
        d.extension = [{ url: HIDDEN, valueBoolean: true }];
      }),
    );
    act(() => store.undo());
    await expect.poll(notices).toMatch(/Undid: .*hidden/i);
  });
});

describe("undo and redo shortcuts", () => {
  const AskButton = () => {
    const { confirm } = useEditor();
    return (
      <button type="button" onClick={() => void confirm({ title: "Go?" })}>
        Ask
      </button>
    );
  };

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

  it("leave a key to the text field that another store took away", () => {
    const { rerender, getByLabelText } = setup();
    const title = getByLabelText("Title");
    title.focus();
    const other = createEditorStore(q);
    rename(other, "Edited");
    rerender(<AnvilEditor store={other} />);
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "z",
      ctrlKey: true,
    });
    expect(other.questionnaire().title).toBe("Edited");
  });

  it("leave the editor around another one alone", () => {
    const inner = createEditorStore(q);
    const { store, doc, container } = setup(q, {
      toolbar: { end: <AnvilEditor store={inner} /> },
    });
    rename(store, "Edited");
    const button = query(
      container,
      ".anvil-editor .anvil-editor button",
    ) as HTMLElement;
    fireEvent.keyDown(button, { key: "z", ctrlKey: true });
    expect(doc().title).toBe("Edited");
  });

  it("apply in an editor inside a shadow root inside another editor", () => {
    const portal = document.createElement("div");
    document.body.append(portal);
    const Shadowed = ({ store }: { store: EditorStore }) => {
      const [shadow, setShadow] = useState<ShadowRoot | null>(null);
      return (
        <div
          ref={(host) => {
            if (host && !host.shadowRoot)
              setShadow(host.attachShadow({ mode: "open" }));
          }}
        >
          {shadow &&
            createPortal(
              <GroveProvider router={router} root={portal}>
                <AnvilEditor store={store} />
              </GroveProvider>,
              shadow,
            )}
        </div>
      );
    };
    try {
      const inner = createEditorStore(q);
      const { store, doc, container } = setup(q, {
        toolbar: { end: <Shadowed store={inner} /> },
      });
      rename(store, "Outer");
      rename(inner, "Inner");
      const shadow = defined(
        [...container.querySelectorAll("div")].find((div) => div.shadowRoot)
          ?.shadowRoot,
        "the shadow root",
      );
      const title = defined(
        shadow.querySelector<HTMLInputElement>("input"),
        "a text field",
      );
      fireEvent.keyDown(title, { key: "z", ctrlKey: true, composed: true });
      expect([doc().title, inner.questionnaire().title]).toEqual([
        "Outer",
        "Inner",
      ]);
      const undo = within(
        defined(
          shadow.querySelector<HTMLElement>(".anvil-editor"),
          "the inner editor",
        ),
      ).getByRole("button", { name: /^Undo \(/ });
      fireEvent.keyDown(undo, { key: "z", ctrlKey: true, composed: true });
      expect([doc().title, inner.questionnaire().title]).toEqual([
        "Outer",
        "Check-in",
      ]);
    } finally {
      portal.remove();
    }
  });

  it("leave the editors alone in the dialog of an editor inside another", async () => {
    const Embedded = ({ store }: { store: EditorStore }) => {
      const [root, setRoot] = useState<HTMLDivElement | null>(null);
      return (
        <div ref={setRoot}>
          <GroveProvider router={router} root={root}>
            <AnvilEditor store={store} toolbar={{ end: <AskButton /> }} />
          </GroveProvider>
        </div>
      );
    };
    const inner = createEditorStore(q);
    const { store, doc, getByRole } = setup(q, {
      toolbar: { end: <Embedded store={inner} /> },
    });
    for (const each of [store, inner]) {
      rename(each, "One");
      rename(each, "Two");
      act(() => each.undo());
    }
    fireEvent.click(getByRole("button", { name: "Ask" }));
    const dialog = await screen.findByRole("dialog", { name: "Go?" });
    const ok = buttonIn(dialog, "OK");
    expect(fireEvent.keyDown(ok, { key: "z", ctrlKey: true })).toBe(true);
    expect(
      fireEvent.keyDown(ok, { key: "z", ctrlKey: true, shiftKey: true }),
    ).toBe(true);
    expect([doc().title, inner.questionnaire().title]).toEqual(["One", "One"]);
    fireEvent.click(buttonIn(dialog, "Cancel"));
    // The dialog returns the focus to the inner editor's tree after a timer.
    await afterTimers();

    const innerEditor = defined(
      getByRole("button", { name: "Ask" }).closest<HTMLElement>(
        ".anvil-editor",
      ),
      "the inner editor",
    );
    fireEvent.contextMenu(
      within(innerEditor).getByRole("treeitem", { name: /Mood/ }),
    );
    const menu = screen.getByRole("menu", { name: "Actions for “Mood?”" });
    expect(innerEditor.contains(menu)).toBe(false);
    const entry = at(within(menu).getAllByRole("menuitem"), 0);
    expect(fireEvent.keyDown(entry, { key: "z", ctrlKey: true })).toBe(true);
    expect([doc().title, inner.questionnaire().title]).toEqual(["One", "One"]);
  });

  it("apply in an editor inside a dialog of the host", () => {
    const store = createEditorStore(q);
    const { getByRole } = render(
      <div role="dialog" aria-label="Host">
        <AnvilEditor store={store} />
      </div>,
    );
    rename(store, "Edited");
    fireEvent.keyDown(getByRole("tree"), { key: "z", ctrlKey: true });
    expect(store.questionnaire().title).toBe("Check-in");
    fireEvent.keyDown(getByRole("tree"), { key: "y", ctrlKey: true });
    expect(store.questionnaire().title).toBe("Edited");
  });

  it("leave a key without focus alone while a dialog asks", async () => {
    const { store, doc, getByRole } = setup(q, {
      toolbar: { end: <AskButton /> },
    });
    rename(store, "Edited");
    fireEvent.click(getByRole("button", { name: "Ask" }));
    const ok = buttonIn(
      await screen.findByRole("dialog", { name: "Go?" }),
      "OK",
    );
    ok.blur();
    expect(fireEvent.keyDown(document.body, { key: "z", ctrlKey: true })).toBe(
      true,
    );
    expect(doc().title).toBe("Edited");
  });

  it("leave a key without a step to undo, or one that the host handled, alone", () => {
    const { store, doc, getByRole } = setup();
    const row = getByRole("tree").querySelector<HTMLElement>(
      '[role="treeitem"][tabindex="0"]',
    );
    act(() => defined(row, "the focusable row").focus());
    expect(document.activeElement).toBe(row);
    const press = () =>
      fireEvent.keyDown(document.activeElement as HTMLElement, {
        key: "z",
        ctrlKey: true,
      });
    // Without a step to undo, the key stays with the page.
    expect(press()).toBe(true);
    rename(store, "Edited");
    const handle = (event: Event) => event.preventDefault();
    window.addEventListener("keydown", handle, { capture: true });
    press();
    window.removeEventListener("keydown", handle, { capture: true });
    expect(doc().title).toBe("Edited");
    // Without the host's handler, the same key undoes.
    expect(press()).toBe(false);
    expect(doc().title).toBe("Check-in");
  });

  it("apply in the editor but not in text fields or outside it", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    try {
      const { store, doc, getByLabelText, getByRole } = setup(q, {
        toolbar: { end: <ToolbarFields /> },
      });
      rename(store, "One");
      rename(store, "Two");
      const tree = getByRole("tree");

      fireEvent.keyDown(tree, { key: "z", ctrlKey: true });
      expect(doc().title).toBe("One");
      fireEvent.keyDown(tree, { key: "z", ctrlKey: true, shiftKey: true });
      expect(doc().title).toBe("Two");
      fireEvent.keyDown(tree, { key: "z", metaKey: true });
      expect(doc().title).toBe("One");
      fireEvent.keyDown(tree, { key: "y", ctrlKey: true });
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
      // With the focus nowhere, no editor is known to be meant.
      expect(
        fireEvent.keyDown(document.body, { key: "z", ctrlKey: true }),
      ).toBe(true);
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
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
  // The core rules add one warning of their own to this questionnaire.
  it("counts errors and warnings in the status button", () => {
    const { store, getByRole } = setup(
      { ...q, name: "e1w0" },
      {
        plugins: [...defaultPlugins, issuesPlugin],
      },
    );
    const status = () => getByRole("button", { name: /Valid|error|warning/ });
    expect(status().textContent).toBe("1 error, 1 warning");
    expect(status().dataset.variant).toBe("destructiveLight");
    const setName = (name: string) =>
      act(() =>
        store.updateRoot((d) => {
          d.name = name;
        }),
      );
    setName("e2w1");
    expect(status().textContent).toBe("2 errors, 2 warnings");
    setName("e0w0");
    expect(status().textContent).toBe("1 warning");
    expect(status().dataset.variant).toBe("warningLight");
    fireEvent.click(status());
    expect(status().getAttribute("title")).toBe("Hide the issues");
  });

  it("switches the side panel tab from the panel's own tabs", () => {
    const { button, getByRole } = setup();
    fireEvent.click(button("Preview"));
    fireEvent.mouseDown(getByRole("tab", { name: "JSON" }));
    expect(button("JSON").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("history menus", () => {
  type Kind = "Undo" | "Redo";
  const button = ({ container }: { container: HTMLElement }, kind: Kind) =>
    within(container).getByRole("button", {
      name: new RegExp(`^${kind} \\(`),
    });
  const toggle = ({ container }: { container: HTMLElement }, kind: Kind) =>
    within(container).getByRole("button", { name: `${kind} history` });
  const control = (utils: { container: HTMLElement }, kind: Kind) =>
    defined(button(utils, kind).parentElement, "the history control");
  const menus = () =>
    screen.queryAllByRole("menu").map((menu) => menu.ariaLabel);
  /** Opens a list with ↓ on its Undo or Redo button, which moves the focus to its first step. */
  const openByKey = async (utils: { container: HTMLElement }, kind: Kind) => {
    button(utils, kind).focus();
    fireEvent.keyDown(button(utils, kind), { key: "ArrowDown" });
    const menu = screen.getByRole("menu", { name: `${kind} history` });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(menu).getAllByRole("menuitem")[0],
      ),
    );
    return menu;
  };
  /** Moves the focus within an open list with a key, as the list does after a moment. */
  const press = async (key: string, expected: () => HTMLElement) => {
    fireEvent.keyDown(document.activeElement as HTMLElement, { key });
    await waitFor(() => expect(document.activeElement).toBe(expected()));
  };

  it("undoes and redoes on a click of its buttons without opening a list", () => {
    const utils = setup();
    rename(utils.store, "One");
    fireEvent.click(button(utils, "Undo"));
    expect(utils.doc().title).toBe("Check-in");
    expect(menus()).toEqual([]);
    fireEvent.click(button(utils, "Redo"));
    expect(utils.doc().title).toBe("One");
    expect(menus()).toEqual([]);
  });

  it("opens a list from the button next to Undo and Redo, named in the editor's language", () => {
    const utils = setup();
    rename(utils.store, "One");
    rename(utils.store, "Two");
    act(() => utils.store.undo());
    expect(toggle(utils, "Undo").getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.pointerDown(toggle(utils, "Undo"), { button: 0 });
    const menu = utils.getByRole("menu", { name: "Undo history" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((step) => step.textContent),
    ).toEqual(["Renamed to One"]);
    fireEvent.click(within(menu).getByRole("menuitem"));
    expect(utils.doc().title).toBe("Check-in");
    expect(menus()).toEqual([]);
    fireEvent.pointerDown(toggle(utils, "Redo"), { button: 0 });
    expect(menus()).toEqual(["Redo history"]);
    cleanup();

    const store = createEditorStore(q);
    rename(store, "Eins");
    render(<AnvilEditor store={store} uiLocale="de" />);
    expect(
      screen.getByRole("button", { name: "Rückgängig-Verlauf" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Wiederholen-Verlauf" }),
    ).toBeTruthy();
  });

  it("opens nothing and leaves the focus where it is when the pointer rests on the buttons", () => {
    const utils = setup();
    rename(utils.store, "One");
    rename(utils.store, "Two");
    act(() => utils.store.undo());
    const title = utils.getByLabelText("Title");
    title.focus();
    for (const kind of ["Undo", "Redo"] as const)
      for (const target of [
        control(utils, kind),
        button(utils, kind),
        toggle(utils, kind),
      ]) {
        fireEvent.pointerEnter(target, { pointerType: "mouse" });
        fireEvent.mouseEnter(target);
        fireEvent.pointerMove(target, { pointerType: "mouse" });
        fireEvent.mouseOver(target);
        fireEvent.pointerLeave(target, { pointerType: "mouse" });
        fireEvent.mouseLeave(target);
      }
    expect(menus()).toEqual([]);
    expect(document.activeElement).toBe(title);
  });

  it("ignores a held Enter or Space, which would undo and redo in turn", () => {
    const utils = setup();
    rename(utils.store, "One");
    const undo = button(utils, "Undo");
    undo.focus();
    // A browser activates a button on a key event that is not cancelled.
    expect(fireEvent.keyDown(undo, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(undo, { key: " ", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(undo, { key: "Enter" })).toBe(true);
  });

  it("opens with ↓, moves with the arrows and closes only the list with Escape", async () => {
    const utils = setup();
    for (let i = 1; i <= 17; i++) rename(utils.store, `T${i}`);
    // Nothing is open, so Escape is left to the host.
    expect(fireEvent.keyDown(button(utils, "Undo"), { key: "Escape" })).toBe(
      true,
    );
    const menu = await openByKey(utils, "Undo");
    const steps = within(menu).getAllByRole("menuitem");
    expect(steps).toHaveLength(15);
    expect(menu.textContent).toContain("2 older steps not shown");
    expect(menu.textContent).toContain(
      "Click a step to undo it and everything above",
    );
    await press("ArrowDown", () => at(steps, 1));
    await press("ArrowUp", () => at(steps, 0));
    await press("ArrowUp", () => at(steps, 14)); // wraps around
    await press("ArrowDown", () => at(steps, 0));
    await press("End", () => at(steps, 14));
    await press("Home", () => at(steps, 0));
    expect(fireEvent.keyDown(at(steps, 0), { key: "Escape" })).toBe(false);
    expect(menus()).toEqual([]);
    expect(document.activeElement).toBe(button(utils, "Undo"));
    expect(utils.doc().title).toBe("T17");
  });

  it("goes back to a step and lists the steps to redo", async () => {
    const utils = setup();
    for (let i = 1; i <= 3; i++) rename(utils.store, `T${i}`);
    const menu = await openByKey(utils, "Undo");
    await press("ArrowDown", () =>
      at(within(menu).getAllByRole("menuitem"), 1),
    );
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Enter" });
    expect(utils.doc().title).toBe("T1");
    expect(menus()).toEqual([]);
    expect(document.activeElement).toBe(button(utils, "Undo"));

    const redo = await openByKey(utils, "Redo");
    expect(redo.textContent).toContain(
      "Click a step to redo it and everything above",
    );
    expect(redo.textContent).not.toContain("not shown");
    fireEvent.click(at(within(redo).getAllByRole("menuitem"), 0));
    expect(utils.doc().title).toBe("T2");
  });

  it("shows one list at a time", async () => {
    const utils = setup();
    rename(utils.store, "One");
    rename(utils.store, "Two");
    act(() => utils.store.undo());
    await openByKey(utils, "Undo");
    fireEvent.pointerDown(toggle(utils, "Redo"), { button: 0 });
    expect(menus()).toEqual(["Redo history"]);
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "Escape",
    });
    expect(menus()).toEqual([]);
  });

  it("moves the focus to the other button after the last step", async () => {
    const utils = setup();
    rename(utils.store, "One");
    button(utils, "Undo").focus();
    fireEvent.click(button(utils, "Undo"));
    expect(document.activeElement).toBe(button(utils, "Redo"));
    fireEvent.click(button(utils, "Redo"));
    expect(document.activeElement).toBe(button(utils, "Undo"));

    const menu = await openByKey(utils, "Undo");
    fireEvent.click(within(menu).getByRole("menuitem"));
    expect(document.activeElement).toBe(button(utils, "Redo"));
  });

  it("moves the focus to the other button after the last step by keyboard", () => {
    const utils = setup();
    rename(utils.store, "One");
    button(utils, "Undo").focus();
    fireEvent.keyDown(button(utils, "Undo"), { key: "z", ctrlKey: true });
    expect(utils.doc().title).toBe("Check-in");
    expect(document.activeElement).toBe(button(utils, "Redo"));
    fireEvent.keyDown(button(utils, "Redo"), {
      key: "z",
      metaKey: true,
      shiftKey: true,
    });
    expect(utils.doc().title).toBe("One");
    expect(document.activeElement).toBe(button(utils, "Undo"));
  });

  it("tells its lists from those of an editor inside its toolbar", async () => {
    const inner = createEditorStore(q);
    const outer = setup(q, { toolbar: { end: <AnvilEditor store={inner} /> } });
    rename(outer.store, "One");
    rename(inner, "Inner");
    const [outerUndo, innerUndo] = screen
      .getAllByRole("button", { name: /^Undo \(/ })
      .map((undo) => defined(undo.parentElement, "the history control"));
    const innerControl = defined(innerUndo, "the inner control");
    const outerControl = defined(outerUndo, "the outer control");
    const outerButton = query(outerControl, "button") as HTMLElement;
    outerButton.focus();
    fireEvent.keyDown(outerButton, { key: "ArrowDown" });
    await waitFor(() =>
      expect(document.activeElement?.textContent).toBe("Renamed to One"),
    );
    // With no step left in either list, the focus does not go to the inner editor.
    act(() => outer.store.load(q, { resetHistory: true }));
    expect(innerControl.contains(document.activeElement)).toBe(false);
  });

  it("leaves Escape to the host when the focus is outside the editor", async () => {
    const utils = setup();
    rename(utils.store, "One");
    await openByKey(utils, "Undo");
    // Moving the focus out of the list closes it.
    const title = utils.getByLabelText("Title");
    act(() => title.focus());
    expect(menus()).toEqual([]);
    const field = document.createElement("input");
    document.body.append(field);
    try {
      field.focus();
      expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(true);
    } finally {
      field.remove();
    }
  });

  it("takes the focus back only when the focused step disappears", async () => {
    const [first, second] = [setup(), setup()];
    rename(first.store, "One");
    rename(first.store, "Two");
    rename(second.store, "Edited");
    const menu = await openByKey(first, "Undo");
    await press("End", () => at(within(menu).getAllByRole("menuitem"), 1));
    fireEvent.click(document.activeElement as HTMLElement);
    expect(document.activeElement).toBe(button(first, "Redo"));
    fireEvent.click(button(first, "Redo"));
    const title = within(second.container).getByLabelText("Title");
    title.focus();
    act(() => first.store.undo());
    expect(document.activeElement).toBe(title);
  });

  it("leaves the focus where the host moved it when a step is chosen", async () => {
    const field = document.createElement("input");
    document.body.append(field);
    try {
      const utils = setup(q, { onChange: () => field.focus() });
      rename(utils.store, "One");
      rename(utils.store, "Two");
      field.blur();
      await openByKey(utils, "Undo");
      fireEvent.click(document.activeElement as HTMLElement);
      expect(utils.doc().title).toBe("One");
      expect(document.activeElement).toBe(field);
    } finally {
      field.remove();
    }
  });

  it("keeps the focus when a shortcut removes the focused step", async () => {
    const utils = setup();
    rename(utils.store, "One");
    rename(utils.store, "Two");
    const menu = await openByKey(utils, "Undo");
    await press("End", () => at(within(menu).getAllByRole("menuitem"), 1));
    act(() => utils.store.undo());
    expect(document.activeElement).toBe(utils.getByRole("menuitem"));
    act(() => utils.store.undo());
    expect(document.activeElement).toBe(button(utils, "Redo"));
    act(() => utils.store.redo());
    expect(menus()).toEqual([]);
  });

  it("ignores a held Enter or Space that moved into the list", async () => {
    for (const key of ["Enter", " "]) {
      const utils = setup();
      rename(utils.store, "One");
      rename(utils.store, "Two");
      const history = toggle(utils, "Undo");
      history.focus();
      fireEvent.keyDown(history, { key });
      const menu = utils.getByRole("menu", { name: "Undo history" });
      const first = within(menu).getAllByRole("menuitem")[0];
      await waitFor(() => expect(document.activeElement).toBe(first));
      expect(
        fireEvent.keyDown(defined(first, "the first step"), {
          key,
          repeat: true,
        }),
      ).toBe(false);
      expect(utils.doc().title).toBe("Two");
      expect(menus()).toEqual(["Undo history"]);
      cleanup();
    }
  });

  it("undoes and redoes with the shortcuts while the focus is in the list", async () => {
    const utils = setup();
    for (let i = 1; i <= 3; i++) rename(utils.store, `T${i}`);
    const menu = await openByKey(utils, "Undo");
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "z",
      ctrlKey: true,
    });
    expect(utils.doc().title).toBe("T2");
    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "z",
      metaKey: true,
      shiftKey: true,
    });
    expect(utils.doc().title).toBe("T3");
  });

  it("does not take the focus back when a click elsewhere closes the list", async () => {
    const [first, second] = [setup(), setup()];
    rename(first.store, "One");
    rename(first.store, "Two");
    rename(second.store, "Edited");
    const menu = await openByKey(first, "Undo");
    await press("ArrowDown", () =>
      at(within(menu).getAllByRole("menuitem"), 1),
    );
    // The menu listens for clicks outside after a moment.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    fireEvent.pointerDown(query(second.container, ".anvil-doc-title"));
    expect(menus()).toEqual([]);
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect([first.doc().title, second.doc().title]).toEqual(["Two", "Edited"]);
  });

  it("closes the list when the host takes the focus away and leaves Escape to the host", async () => {
    const utils = setup();
    rename(utils.store, "One");
    await openByKey(utils, "Undo");
    act(() => (document.activeElement as HTMLElement).blur());
    // At once, before any timer.
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(true);
    expect(menus()).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });

  it("renders the list into a native dialog around the editor also inside a provider whose root is outside it", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    try {
      const store = createEditorStore(q);
      rename(store, "One");
      const { container } = render(
        <dialog open>
          <GroveProvider router={router} root={root}>
            <AnvilEditor store={store} />
          </GroveProvider>
        </dialog>,
      );
      const menu = await openByKey({ container }, "Undo");
      expect(query(container, "dialog").contains(menu)).toBe(true);
    } finally {
      root.remove();
    }
  });

  it("opens the list on a click alone, as assistive technology sends it", () => {
    const utils = setup();
    rename(utils.store, "One");
    act(() => toggle(utils, "Undo").click());
    expect(menus()).toEqual(["Undo history"]);
  });

  it("renders on a server, where there are no element classes", () => {
    const store = createEditorStore(q);
    rename(store, "One");
    vi.stubGlobal("HTMLDialogElement", undefined);
    try {
      expect(renderToString(<AnvilEditor store={store} />)).toContain(
        "Undo history",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("follows an edit of the source alone while the list is open", async () => {
    const store = createEditorStore(
      '{"resourceType":"Questionnaire","status":"draft","extension":[{"url":"https://example.org/mass","valueDecimal":1.00000000000000001}]}',
    );
    rename(store, "One");
    const utils = render(<AnvilEditor store={store} />);
    const menu = await openByKey(utils, "Undo");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(1);
    const before = store.getState().document;
    const exact = store.text();
    // The same number written exactly: a new step without a new document.
    act(() =>
      store.updateRoot(
        (d) => {
          at(d.extension ?? [], 0).valueDecimal = 1;
        },
        { label: "Rounded the mass" },
      ),
    );
    expect(store.getState().document).toBe(before);
    const steps = within(menu).getAllByRole("menuitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      expect.stringContaining("Rounded the mass"),
      expect.stringContaining("Renamed to One"),
    ]);
    const rounded = store.text();
    expect(rounded).not.toBe(exact);
    // The step the user sees is the one that is undone, and only that one.
    fireEvent.click(at(steps, 0));
    expect(store.text()).toBe(exact);
    expect(toQuestionnaire(store.getState().document).title).toBe("One");
    act(() => store.redo());
    expect(store.text()).toBe(rounded);
  });

  it("undoes nothing when the store changes while a step is chosen", async () => {
    const source =
      '{"resourceType":"Questionnaire","status":"draft","extension":[{"url":"https://example.org/mass","valueDecimal":1.00000000000000001}]}';
    const store = createEditorStore(source);
    rename(store, "One");
    let edit = true;
    const utils = render(
      <div
        onClickCapture={() => {
          if (!edit) return;
          edit = false;
          // A host edit of the source alone, committed before the click reaches the list.
          store.updateRoot(
            (d) => {
              at(d.extension ?? [], 0).valueDecimal = 1;
            },
            { label: "Rounded the mass" },
          );
        }}
      >
        <AnvilEditor store={store} />
      </div>,
    );
    const menu = await openByKey(utils, "Undo");
    fireEvent.click(at(within(menu).getAllByRole("menuitem"), 0));
    const rounded = store.text();
    expect(rounded).toContain('"valueDecimal":1}');
    expect(toQuestionnaire(store.getState().document).title).toBe("One");
    // The list stays open with the current steps, and choosing again undoes the one shown.
    const steps = within(
      screen.getByRole("menu", { name: "Undo history" }),
    ).getAllByRole("menuitem");
    expect(steps.map((step) => step.textContent)).toEqual([
      expect.stringContaining("Rounded the mass"),
      expect.stringContaining("Renamed to One"),
    ]);
    fireEvent.click(at(steps, 1));
    expect(store.text()).toBe(source);
  });

  it("redoes nothing when the history changed and returned to the same revision", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    act(() => store.undo());
    let edit = true;
    const utils = render(
      <div
        onClickCapture={() => {
          if (!edit) return;
          edit = false;
          // The host opens another questionnaire and undoes that: the same revision, but the
          // step to redo is now that questionnaire.
          store.load({ ...q, title: "Other" });
          store.undo();
        }}
      >
        <AnvilEditor store={store} />
      </div>,
    );
    const menu = await openByKey(utils, "Redo");
    const revision = store.getState().revision;
    fireEvent.click(at(within(menu).getAllByRole("menuitem"), 0));
    expect(store.getState().revision).toBe(revision);
    expect(toQuestionnaire(store.getState().document).title).toBe("Check-in");
  });

  it("lets no click under way on a step reach the step that replaces it", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const utils = render(<AnvilEditor store={store} />);
    const menu = await openByKey(utils, "Undo");
    const chosen = at(within(menu).getAllByRole("menuitem"), 0);
    act(() => chosen.focus());
    // A drag from the toggle onto the step: the menu chooses it when the pointer is released.
    fireEvent.pointerMove(chosen);
    // The host changes the history while the release is under way, as in a handler of the
    // pointer release that renders at once.
    rename(store, "Two");
    // A modifier key and further movement on the same step during the drag change nothing.
    fireEvent.keyDown(chosen, { key: "Shift" });
    fireEvent.pointerMove(chosen);
    fireEvent.pointerUp(chosen);
    expect(toQuestionnaire(store.getState().document).title).toBe("Two");
    // The list shows the current steps, with the focus at the same place.
    const steps = within(
      screen.getByRole("menu", { name: "Undo history" }),
    ).getAllByRole("menuitem");
    expect(steps).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(steps[0]));
  });

  it("chooses nothing with an entry whose earlier selection the host cancelled", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const utils = render(<AnvilEditor store={store} />);
    const menu = await openByKey(utils, "Undo");
    // The host cancels the first selection before it reaches the entry; the menu stays open.
    const cancel = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("menu.itemSelect", cancel, {
      capture: true,
      once: true,
    });
    fireEvent.click(at(within(menu).getAllByRole("menuitem"), 0));
    expect(toQuestionnaire(store.getState().document).title).toBe("One");
    // A drag onto the entry, released after the host changed the history.
    const chosen = at(
      within(screen.getByRole("menu", { name: "Undo history" })).getAllByRole(
        "menuitem",
      ),
      0,
    );
    fireEvent.pointerMove(chosen);
    rename(store, "Two");
    fireEvent.pointerUp(chosen);
    expect(toQuestionnaire(store.getState().document).title).toBe("Two");
  });

  it("chooses nothing where a press ends on the step that replaced the pressed one", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const utils = render(<AnvilEditor store={store} />);
    const menu = await openByKey(utils, "Undo");
    // A press that began elsewhere, as on the toggle, and drags onto the first step.
    fireEvent.pointerDown(menu, { button: 0 });
    rename(store, "Two");
    // The release lands on the step that replaced it, which the menu would choose by a click of
    // its own.
    const steps = () =>
      within(screen.getByRole("menu", { name: "Undo history" })).getAllByRole(
        "menuitem",
      );
    fireEvent.pointerUp(at(steps(), 0), { button: 0 });
    expect(toQuestionnaire(store.getState().document).title).toBe("Two");
    expect(steps()).toHaveLength(2);
    // A release without a press on the step chooses nothing, also without a change; a click does.
    fireEvent.pointerUp(at(steps(), 0), { button: 0 });
    expect(toQuestionnaire(store.getState().document).title).toBe("Two");
    fireEvent.click(at(steps(), 0));
    expect(toQuestionnaire(store.getState().document).title).toBe("One");
  });

  it("keeps the list and its focus when the host changes the history as a step is chosen", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const utils = render(<AnvilEditor store={store} />);
    const menu = await openByKey(utils, "Undo");
    const change = () => {
      // At once, as a host can, before the step handles its selection.
      // eslint-disable-next-line @eslint-react/dom-no-flush-sync
      flushSync(() =>
        store.updateRoot(
          (d) => {
            d.title = "Two";
          },
          { label: "Renamed to Two" },
        ),
      );
    };
    document.addEventListener("menu.itemSelect", change, {
      capture: true,
      once: true,
    });
    fireEvent.keyDown(at(within(menu).getAllByRole("menuitem"), 0), {
      key: "Enter",
    });
    expect(toQuestionnaire(store.getState().document).title).toBe("Two");
    const steps = within(
      screen.getByRole("menu", { name: "Undo history" }),
    ).getAllByRole("menuitem");
    expect(steps).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(steps[0]));
  });

  it("moves the focus within the editor only when a step is chosen", async () => {
    const store = createEditorStore(q);
    for (const title of ["One", "Two", "Three"]) rename(store, title);
    // The host records when the focus enters the editor, which clears the steps to redo.
    const utils = render(
      <div
        onFocus={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            store.updateRoot((d) => {
              d.meta = { lastUpdated: "2027-01-01T00:00:00Z" };
            });
        }}
      >
        <AnvilEditor store={store} />
      </div>,
    );
    const menu = await openByKey(utils, "Undo");
    const undoable = store.getHistory().undo.length;
    fireEvent.click(at(within(menu).getAllByRole("menuitem"), 1));
    expect(store.getHistory().redo).toHaveLength(2);
    expect(store.getHistory().undo).toHaveLength(undoable - 2);
  });

  it("keeps the focus at its place in the list where the page stops focus events", async () => {
    const store = createEditorStore(q);
    for (const title of ["One", "Two", "Three"]) rename(store, title);
    const utils = render(<AnvilEditor store={store} />);
    const menu = await openByKey(utils, "Undo");
    const stop = (event: Event) => event.stopPropagation();
    window.addEventListener("focusin", stop, true);
    try {
      // The focus moves on to the second step, as with the arrow key.
      const second = at(within(menu).getAllByRole("menuitem"), 1);
      act(() => second.focus());
      rename(store, "Four");
      const steps = within(
        screen.getByRole("menu", { name: "Undo history" }),
      ).getAllByRole("menuitem");
      await waitFor(() => expect(document.activeElement).toBe(steps[1]));
    } finally {
      window.removeEventListener("focusin", stop, true);
    }
  });

  it("chooses nothing when the host changes the history as the focus returns to the button", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    act(() => store.undo());
    let armed = false;
    const utils = render(
      <div
        onFocus={(event) => {
          if (!armed || !(event.target.ariaLabel ?? "").startsWith("Redo ("))
            return;
          armed = false;
          store.load({ ...q, title: "Other" });
          store.undo();
        }}
      >
        <AnvilEditor store={store} />
      </div>,
    );
    const menu = await openByKey(utils, "Redo");
    armed = true;
    fireEvent.keyDown(at(within(menu).getAllByRole("menuitem"), 0), {
      key: "Enter",
    });
    expect(armed).toBe(false);
    expect(toQuestionnaire(store.getState().document).title).toBe("Check-in");
  });

  it("keeps the focus within the editor when a shortcut replaces the steps", async () => {
    const store = createEditorStore(q);
    for (const title of ["One", "Two", "Three"]) rename(store, title);
    // The host records when the focus enters the editor, which clears the steps to redo.
    const utils = render(
      <div
        onFocus={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            store.updateRoot((d) => {
              d.meta = { lastUpdated: "2027-01-01T00:00:00Z" };
            });
        }}
      >
        <AnvilEditor store={store} />
      </div>,
    );
    await openByKey(utils, "Undo");
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "z",
      ctrlKey: true,
    });
    expect(store.getHistory().redo).toHaveLength(1);
    const steps = within(
      screen.getByRole("menu", { name: "Undo history" }),
    ).getAllByRole("menuitem");
    await waitFor(() => expect(document.activeElement).toBe(steps[0]));
  });

  it("changes no store that the host replaced while a step is chosen", async () => {
    const [first, second] = [createEditorStore(q), createEditorStore(q)];
    rename(first, "One");
    let swap = (): void => undefined;
    const Host = () => {
      const [store, setStore] = useState(first);
      // At once, as a host can, so the list's selection runs after the replacement.
      // eslint-disable-next-line @eslint-react/dom-no-flush-sync
      swap = () => flushSync(() => setStore(second));
      return <AnvilEditor store={store} />;
    };
    const utils = render(<Host />);
    const menu = await openByKey(utils, "Undo");
    // The host replaces the store while the menu announces the chosen step, after the menu has
    // registered its selection handler on the old entry.
    const replace = () => swap();
    document.addEventListener("menu.itemSelect", replace, { capture: true });
    try {
      fireEvent.click(at(within(menu).getAllByRole("menuitem"), 0));
    } finally {
      document.removeEventListener("menu.itemSelect", replace, {
        capture: true,
      });
    }
    expect(toQuestionnaire(first.getState().document).title).toBe("One");
    expect(toQuestionnaire(second.getState().document).title).toBe("Check-in");
  });

  it("removes a closed list at once, also where the menu has an exit animation", async () => {
    const style = document.createElement("style");
    style.textContent =
      '[role="menu"][data-state="closed"] { animation-name: exit; }';
    document.head.append(style);
    try {
      const utils = setup();
      rename(utils.store, "One");
      await openByKey(utils, "Undo");
      fireEvent.keyDown(document.activeElement as HTMLElement, {
        key: "Escape",
      });
      expect(document.querySelectorAll('[role="menu"]')).toHaveLength(0);
    } finally {
      style.remove();
    }
  });

  it("gives a host's key handler the shortcut first inside the list", async () => {
    const store = createEditorStore(q);
    for (let i = 1; i <= 2; i++) rename(store, `T${i}`);
    const handled = vi.fn();
    const utils = render(
      <div
        onKeyDown={(event) => {
          if (event.key !== "z") return;
          handled();
          event.stopPropagation();
        }}
      >
        <AnvilEditor store={store} />
      </div>,
    );
    await openByKey(utils, "Undo");
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "z",
      ctrlKey: true,
    });
    expect(handled).toHaveBeenCalledOnce();
    expect(toQuestionnaire(store.getState().document).title).toBe("T2");
  });

  it("closes its menus and takes no keys when the host hides the editor", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const utils = render(
      <div data-testid="host">
        <AnvilEditor store={store} />
      </div>,
    );
    const host = utils.getByTestId("host");
    const root = query(host, ".anvil-editor") as HTMLElement;
    const open = () => document.querySelectorAll('[role="menu"]').length;
    const title = () => toQuestionnaire(store.getState().document).title;
    const hide = async (apply: () => void, undo: () => void) => {
      act(apply);
      await waitFor(() => expect(open()).toBe(0));
      fireEvent.keyDown(query(root, '[role="tree"]'), {
        key: "z",
        ctrlKey: true,
      });
      expect(title()).toBe("One");
      act(undo);
    };

    // The history list, hidden.
    await openByKey(utils, "Undo");
    await hide(
      () => host.setAttribute("hidden", ""),
      () => host.removeAttribute("hidden"),
    );

    // The history list, inert through CSS.
    await openByKey(utils, "Undo");
    await hide(
      () => root.style.setProperty("interactivity", "inert"),
      () => root.style.removeProperty("interactivity"),
    );

    // The Add item menu, inert.
    fireEvent.pointerDown(
      within(query(root, ".anvil-outline") as HTMLElement).getByRole("button", {
        name: "Add item",
      }),
      { button: 0, ctrlKey: false },
    );
    expect(open()).toBe(1);
    await hide(
      () => host.setAttribute("inert", ""),
      () => host.removeAttribute("inert"),
    );

    // The outline's context menu, with the editor no longer displayed.
    fireEvent.contextMenu(within(root).getByRole("tree"));
    expect(open()).toBe(1);
    // jsdom has no checkVisibility, so this also covers browsers without it.
    expect("checkVisibility" in root).toBe(false);
    for (const visibility of ["hidden", "collapse"]) {
      root.style.visibility = visibility;
      expect(isAvailable(root)).toBe(false);
      root.style.visibility = "";
    }
    expect(isAvailable(root)).toBe(true);
    host.style.contentVisibility = "hidden";
    expect(isAvailable(root)).toBe(false);
    host.style.contentVisibility = "";
    // Also where checkVisibility exists: it leaves out the editor's own content-visibility.
    root.checkVisibility = () => true;
    for (const [property, value] of [
      ["content-visibility", "hidden"],
      ["visibility", "hidden"],
      ["interactivity", "inert"],
    ] as const) {
      root.style.setProperty(property, value);
      expect(isAvailable(root)).toBe(false);
      root.style.removeProperty(property);
    }
    expect(isAvailable(root)).toBe(true);
    // An editor without a box of its own, whose content shows, stays available.
    root.checkVisibility = () => false;
    root.style.display = "contents";
    expect(isAvailable(root)).toBe(true);
    host.style.display = "none";
    expect(isAvailable(root)).toBe(false);
    host.style.display = "";
    root.style.display = "";
    Reflect.deleteProperty(root, "checkVisibility");
    const details = document.createElement("details");
    await hide(
      () => {
        host.style.display = "none";
      },
      () => {
        host.style.display = "";
      },
    );

    // The outline's context menu, in a `<details>` element the host closes.
    const place = host.parentElement;
    act(() => {
      host.before(details);
      details.append(host);
      details.open = true;
    });
    fireEvent.contextMenu(within(root).getByRole("tree"));
    expect(open()).toBe(1);
    await hide(
      () => {
        details.open = false;
      },
      () => {
        details.open = true;
      },
    );
    act(() => {
      details.replaceWith(host);
    });
    expect(host.parentElement).toBe(place);

    // The history list, behind a modal dialog.
    const dialog = document.createElement("dialog");
    const matches = dialog.matches.bind(dialog);
    // jsdom has no modal dialogs.
    dialog.matches = ((selector: string) =>
      selector === ":modal" || matches(selector)) as typeof dialog.matches;
    await openByKey(utils, "Undo");
    try {
      await hide(
        () => {
          document.body.append(dialog);
          dialog.setAttribute("open", "");
        },
        () => {
          dialog.remove();
        },
      );
    } finally {
      dialog.remove();
    }
    fireEvent.keyDown(query(root, '[role="tree"]'), {
      key: "z",
      ctrlKey: true,
    });
    expect(title()).toBe("Check-in");
  });

  it("keeps the Add item menu open and usable after it settles", async () => {
    const utils = setup();
    const before = utils.store.getState().document.items.length;
    fireEvent.pointerDown(
      within(query(utils.root(), ".anvil-outline") as HTMLElement).getByRole(
        "button",
        { name: "Add item" },
      ),
      { button: 0, ctrlKey: false },
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const menu = screen.getByRole("menu");
    fireEvent.click(
      defined(within(menu).getAllByRole("menuitem")[0], "a template"),
    );
    expect(utils.store.getState().document.items.length).toBe(before + 1);
  });

  it("takes no entry of a menu while the editor is hidden by style alone", async () => {
    const style = document.createElement("style");
    style.textContent =
      '[role="menu"][data-state="closed"] { animation-name: exit; }';
    document.head.append(style);
    try {
      const utils = setup();
      rename(utils.store, "One");
      const root = utils.root();
      const before = utils.store.getState().document.items.length;
      const addItem = within(
        query(root, ".anvil-outline") as HTMLElement,
      ).getByRole("button", { name: "Add item" });
      // A closed Add item menu is gone at once, also with an exit animation.
      fireEvent.pointerDown(addItem, { button: 0, ctrlKey: false });
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      expect(document.querySelectorAll('[role="menu"]')).toHaveLength(0);
      // So is the outline's context menu, after Escape and when the host hides the editor.
      const tree = within(root).getByRole("tree");
      fireEvent.contextMenu(tree);
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      expect(document.querySelectorAll('[role="menu"]')).toHaveLength(0);
      fireEvent.contextMenu(tree);
      expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
      act(() => root.setAttribute("hidden", ""));
      await waitFor(() =>
        expect(document.querySelectorAll('[role="menu"]')).toHaveLength(0),
      );
      act(() => root.removeAttribute("hidden"));

      await openByKey(utils, "Undo");
      // A style rule can hide the editor without a change that the menus observe.
      root.checkVisibility = () => false;
      fireEvent.click(document.activeElement as HTMLElement);
      expect(utils.doc().title).toBe("One");
      Reflect.deleteProperty(root, "checkVisibility");
      fireEvent.keyDown(document.activeElement as HTMLElement, {
        key: "Escape",
      });

      fireEvent.pointerDown(addItem, { button: 0, ctrlKey: false });
      root.checkVisibility = () => false;
      fireEvent.click(
        defined(
          within(screen.getByRole("menu")).getAllByRole("menuitem")[0],
          "a template",
        ),
      );
      expect(utils.store.getState().document.items.length).toBe(before);
    } finally {
      style.remove();
    }
  });

  it("serves the editor in the modal dialog on top, also with another modal dialog open", async () => {
    const modal = (dialog: HTMLDialogElement) => {
      const matches = dialog.matches.bind(dialog);
      // jsdom has no modal dialogs.
      dialog.matches = ((selector: string) =>
        (selector === ":modal" && dialog.open) ||
        matches(selector)) as typeof dialog.matches;
      return dialog;
    };
    const store = createEditorStore(q);
    rename(store, "One");
    rename(store, "Two");
    const title = () => toQuestionnaire(store.getState().document).title;
    const { container } = render(
      <>
        <dialog open data-testid="a">
          <button type="button">In A</button>
        </dialog>
        <dialog open data-testid="b">
          <AnvilEditor store={store} />
        </dialog>
      </>,
    );
    const [a, b] = [...container.querySelectorAll("dialog")].map(modal);
    // B holds the focus, so it is on top.
    const menu = await openByKey({ container: defined(b, "B") }, "Undo");
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(menu.isConnected).toBe(true);
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "z",
      ctrlKey: true,
    });
    expect(title()).toBe("One");
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "Escape",
    });

    // With the focus in A, A is on top and the editor in B takes no keys.
    act(() => (query(defined(a, "A"), "button") as HTMLElement).focus());
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "z",
      ctrlKey: true,
    });
    expect(title()).toBe("One");
    // Once A closes, the editor in B serves the keys again.
    act(() => a?.removeAttribute("open"));
    fireEvent.keyDown(query(defined(b, "B"), '[role="tree"]'), {
      key: "z",
      ctrlKey: true,
    });
    expect(title()).toBe("Check-in");
  });

  it("takes no shortcut from a list whose store the host replaced during the key", async () => {
    const [first, second] = [createEditorStore(q), createEditorStore(q)];
    for (const store of [first, second]) {
      rename(store, "One");
      rename(store, "Two");
    }
    const Host = () => {
      const [store, setStore] = useState(first);
      return (
        <div
          onKeyDown={(event) => {
            // At once, as a host can, so the editor handles the key with the new store.
            // eslint-disable-next-line @eslint-react/dom-no-flush-sync
            if (event.key === "z") flushSync(() => setStore(second));
          }}
        >
          <AnvilEditor store={store} />
        </div>
      );
    };
    const utils = render(<Host />);
    await openByKey(utils, "Undo");
    fireEvent.keyDown(document.activeElement as HTMLElement, {
      key: "z",
      ctrlKey: true,
    });
    expect([first, second].map((store) => store.questionnaire().title)).toEqual(
      ["Two", "Two"],
    );
  });

  it("closes its menus when the host makes the slot around an editor inert", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const element = document.createElement("div");
    const section = document.createElement("section");
    const container = document.createElement("div");
    const portal = document.createElement("div");
    section.append(document.createElement("slot"));
    element.attachShadow({ mode: "open" }).append(section);
    element.append(container);
    document.body.append(element, portal);
    try {
      const utils = render(
        <GroveProvider router={router} root={portal}>
          <AnvilEditor store={store} />
        </GroveProvider>,
        { container },
      );
      const root = query(container, ".anvil-editor") as HTMLElement;
      await openByKey(utils, "Undo");
      act(() => section.setAttribute("inert", ""));
      expect(isAvailable(root)).toBe(false);
      await waitFor(() =>
        expect(screen.queryAllByRole("menu")).toHaveLength(0),
      );
      expect(toQuestionnaire(store.getState().document).title).toBe("One");
      utils.unmount();
    } finally {
      element.remove();
      portal.remove();
    }
  });

  it("closes its menus when the editor loses its slot", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const element = document.createElement("div");
    const slot = document.createElement("slot");
    const fallback = document.createElement("div");
    const container = document.createElement("div");
    const portal = document.createElement("div");
    slot.name = "editor";
    container.slot = "editor";
    element.attachShadow({ mode: "open" }).append(slot);
    element.append(container);
    document.body.append(element, portal);
    try {
      const utils = render(
        <GroveProvider router={router} root={portal}>
          <AnvilEditor store={store} />
        </GroveProvider>,
        { container },
      );
      const root = query(container, ".anvil-editor") as HTMLElement;
      expect(isAvailable(root)).toBe(true);
      await openByKey(utils, "Undo");
      act(() => {
        container.slot = "elsewhere";
      });
      expect(isAvailable(root)).toBe(false);
      await waitFor(() =>
        expect(screen.queryAllByRole("menu")).toHaveLength(0),
      );
      expect(toQuestionnaire(store.getState().document).title).toBe("One");
      // Content of a slot shows only while the slot takes nothing.
      container.slot = "";
      act(() => {
        slot.removeAttribute("name");
        slot.append(fallback);
        fallback.append(container);
      });
      expect(isAvailable(root)).toBe(true);
      act(() => element.append(document.createElement("span")));
      expect(isAvailable(root)).toBe(false);
      utils.unmount();
    } finally {
      element.remove();
      portal.remove();
    }
  });

  it("keeps Add item modal and open when the host hides the editor from assistive technology", async () => {
    const store = createEditorStore(q);
    const utils = render(
      <div data-testid="host">
        <AnvilEditor store={store} />
      </div>,
    );
    const host = utils.getByTestId("host");
    const root = query(host, ".anvil-editor") as HTMLElement;
    const items = () => toQuestionnaire(store.getState().document).item?.length;
    const before = items();
    fireEvent.pointerDown(
      within(query(root, ".anvil-outline") as HTMLElement).getByRole("button", {
        name: "Add item",
      }),
      { button: 0, ctrlKey: false },
    );
    const menu = screen.getByRole("menu");
    // Modal: the page outside the menu takes no pointer input, so the click that closes the menu
    // reaches no control under it.
    expect(document.body.style.pointerEvents).toBe("none");
    act(() => host.setAttribute("aria-hidden", "true"));
    expect(isAvailable(root)).toBe(true);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByRole("menu", { hidden: true })).toBe(menu);
    fireEvent.click(
      defined(
        within(menu).getAllByRole("menuitem", { hidden: true })[0],
        "a template",
      ),
    );
    expect(items()).toBe((before ?? 0) + 1);
  });

  it("closes its menus and takes no keys when the host makes an editor in a shadow root inert", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    const shadowHost = document.createElement("div");
    const wrapper = document.createElement("div");
    const container = document.createElement("div");
    const portal = document.createElement("div");
    shadowHost.attachShadow({ mode: "open" }).append(wrapper);
    wrapper.append(container);
    document.body.append(shadowHost, portal);
    try {
      const utils = render(
        <GroveProvider router={router} root={portal}>
          <AnvilEditor store={store} />
        </GroveProvider>,
        { container },
      );
      const title = () => toQuestionnaire(store.getState().document).title;
      for (const inert of [shadowHost, wrapper]) {
        await openByKey(utils, "Undo");
        const step = document.activeElement as HTMLElement;
        expect(portal.contains(step)).toBe(true);
        act(() => inert.setAttribute("inert", ""));
        expect(
          isAvailable(query(container, ".anvil-editor") as HTMLElement),
        ).toBe(false);
        await waitFor(() =>
          expect(screen.queryAllByRole("menu")).toHaveLength(0),
        );
        fireEvent.keyDown(step, { key: "z", ctrlKey: true });
        expect(title()).toBe("One");
        act(() => inert.removeAttribute("inert"));
      }
      utils.unmount();
    } finally {
      shadowHost.remove();
      portal.remove();
    }
  });

  it("starts with its menus closed when React shows a hidden editor again", async () => {
    const [first, second] = [createEditorStore(q), createEditorStore(q)];
    for (const store of [first, second]) rename(store, "One");
    const Host = ({ mode }: { mode: "visible" | "hidden" }) => (
      <>
        <Activity mode={mode}>
          <div data-testid="a">
            <AnvilEditor store={first} />
          </div>
        </Activity>
        <div data-testid="b">
          <AnvilEditor store={second} />
        </div>
      </>
    );
    const utils = render(<Host mode="visible" />);
    const a = utils.getByTestId("a");
    await openByKey({ container: a }, "Undo");
    utils.rerender(<Host mode="hidden" />);
    const other = button({ container: utils.getByTestId("b") }, "Undo");
    act(() => other.focus());
    utils.rerender(<Host mode="visible" />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(0);
    expect(document.activeElement).toBe(other);
  });

  it("renders the list into the dialog around the editor", async () => {
    const store = createEditorStore(q);
    rename(store, "One");
    render(
      <Dialog title="Edit" onClose={() => undefined}>
        <AnvilEditor store={store} />
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    const menu = await openByKey({ container: dialog }, "Undo");
    expect(dialog.contains(menu)).toBe(true);
    cleanup();

    const native = createEditorStore(q);
    rename(native, "One");
    const { container } = render(
      <dialog open>
        <AnvilEditor store={native} />
      </dialog>,
    );
    const element = query(container, "dialog");
    expect(element.contains(await openByKey({ container }, "Undo"))).toBe(true);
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
    const { getByRole } = setup(q, { toolbar: { end: <Ask /> } });
    fireEvent.click(getByRole("button", { name: /^Ask/ }));
    let dialog = getByRole("dialog", { name: "Proceed?" });
    expect(dialog.querySelector("p")).toBeNull();
    const ok = buttonIn(dialog, "OK");
    expect(ok.getAttribute("data-variant")).toBe("default");
    expect(document.activeElement).toBe(ok);
    fireEvent.click(ok);
    await settle();
    expect(getByRole("button", { name: /^Ask/ }).textContent).toBe("Ask true");

    fireEvent.click(getByRole("button", { name: /^Ask/ }));
    dialog = getByRole("dialog", { name: "Proceed?" });
    fireEvent.click(buttonIn(dialog, "Close"));
    await settle();
    expect(getByRole("button", { name: /^Ask/ }).textContent).toBe("Ask false");
  });

  it("answers no on Escape and on a click outside the dialog", async () => {
    const { getByRole, queryByRole } = setup(q, {
      toolbar: { end: <Ask /> },
    });
    fireEvent.click(getByRole("button", { name: /^Ask/ }));
    await settle();
    fireEvent.keyDown(getByRole("dialog", { name: "Proceed?" }), {
      key: "Escape",
    });
    await settle();
    expect(queryByRole("dialog")).toBeNull();
    expect(getByRole("button", { name: /^Ask/ }).textContent).toBe("Ask false");

    fireEvent.click(getByRole("button", { name: /^Ask/ }));
    getByRole("dialog", { name: "Proceed?" });
    await afterTimers();
    clickOverlay();
    await afterTimers();
    expect(queryByRole("dialog")).toBeNull();
  });

  it("does not run a notice's action once the notice no longer applies", async () => {
    const { store, doc } = setup();
    rename(store, "One");
    act(() => store.undo());
    act(() => store.redo());
    const undo = await screen.findByRole("button", { name: "Undo" });
    rename(store, "Two");
    fireEvent.click(undo);
    expect(doc().title).toBe("Two");
  });

  it("starts the views and lists anew with another store", () => {
    const { store, rerender, queryByRole, getByRole } = setup();
    const other = createEditorStore(q);
    for (const each of [store, other]) rename(each, "Edited");
    fireEvent.keyDown(getByRole("button", { name: /^Undo \(/ }), {
      key: "ArrowDown",
    });
    expect(getByRole("menu", { name: "Undo history" })).toBeTruthy();
    rerender(<AnvilEditor store={other} />);
    expect(queryByRole("menu")).toBeNull();
    expect(other.questionnaire().title).toBe("Edited");
  });

  it("shows questions of the current store only", async () => {
    const answers: string[] = [];
    let askLate = () => Promise.resolve();
    const AskOnce = ({ name }: { name: string }) => {
      const { confirm } = useEditor();
      useLayoutEffect(() => {
        const ask = (title: string) =>
          confirm({ title, message: "" }).then((ok) => {
            answers.push(`${title} ${String(ok)}`);
          });
        if (name === "first") askLate = () => ask("Late");
        else void ask("New");
      }, [confirm, name]);
      return null;
    };
    const { rerender, getByRole, queryByRole } = setup(q, {
      toolbar: { end: <AskOnce name="first" /> },
    });
    rerender(
      <AnvilEditor
        store={createEditorStore(q)}
        toolbar={{ end: <AskOnce name="second" /> }}
      />,
    );
    await settle();
    await act(() => askLate());
    expect(getByRole("dialog", { name: "New" })).toBeTruthy();
    expect(queryByRole("dialog", { name: "Late" })).toBeNull();
    expect(answers).toEqual(["Late false"]);
  });

  it("asks a question on mount, also in Strict Mode", async () => {
    const answers: boolean[] = [];
    const AskOnMount = () => {
      const { confirm } = useEditor();
      useLayoutEffect(() => {
        void confirm({ title: "Start?", message: "" }).then((ok) =>
          answers.push(ok),
        );
      }, [confirm]);
      return null;
    };
    const { getByRole, queryByRole } = render(
      <StrictMode>
        <AnvilEditor
          store={createEditorStore(q)}
          toolbar={{ end: <AskOnMount /> }}
        />
      </StrictMode>,
    );
    await settle();
    expect(answers).toEqual([false]);
    fireEvent.click(buttonIn(getByRole("dialog", { name: "Start?" }), "OK"));
    await settle();
    expect(answers).toEqual([false, true]);
    expect(queryByRole("dialog")).toBeNull();
  });

  it("leaves the focus where it went when the host replaces the store", async () => {
    const elsewhere = setup();
    const { getByRole, rerender } = setup(q, { toolbar: { end: <Ask /> } });
    const ask = getByRole("button", { name: /^Ask/ });
    ask.focus();
    fireEvent.click(ask);
    await settle();
    rerender(
      <AnvilEditor store={createEditorStore(q)} toolbar={{ end: <Ask /> }} />,
    );
    const target = query(elsewhere.container, ".anvil-row-root") as HTMLElement;
    target.focus();
    await afterTimers();
    expect(document.activeElement).toBe(target);
  });

  it("gives the focus to nothing of the store that replaced the one asked about", async () => {
    const other = setup();
    rename(other.store, "Edited");
    const { getByRole, rerender } = setup(q, { toolbar: { end: <Ask /> } });
    const ask = getByRole("button", { name: /^Ask/ });
    ask.focus();
    fireEvent.click(ask);
    await settle();
    const replacement = createEditorStore(q);
    rename(replacement, "Edited");
    rerender(<AnvilEditor store={replacement} toolbar={{ end: <Ask /> }} />);
    await afterTimers();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(replacement.questionnaire().title).toBe("Edited");
  });

  it("gives the focus back to its own outline, not to an editor inside its toolbar", async () => {
    const AskThenDisable = () => {
      const { confirm } = useEditor();
      const [asked, setAsked] = useState(false);
      return (
        <button
          type="button"
          disabled={asked}
          onClick={() => {
            void confirm({ title: "Proceed?", message: "" });
            setAsked(true);
          }}
        >
          Ask once
        </button>
      );
    };
    const inner = createEditorStore({ ...q, title: "Inner" });
    const { container, getByRole } = setup(q, {
      toolbar: {
        end: (
          <>
            <AnvilEditor store={inner} />
            <AskThenDisable />
          </>
        ),
      },
    });
    const ask = getByRole("button", { name: "Ask once" });
    ask.focus();
    fireEvent.click(ask);
    fireEvent.click(buttonIn(getByRole("dialog"), "Cancel"));
    await afterTimers();
    expect(document.activeElement?.closest(".anvil-editor")).toBe(
      query(container, ".anvil-editor"),
    );
  });

  it("ends questions and notices of a store that the host replaces", async () => {
    const { store, getByRole, queryByRole, rerender, notices } = setup(q, {
      toolbar: { end: <Ask /> },
    });
    rename(store, "Edited");
    act(() => store.undo());
    await expect.poll(notices).toContain("Undid");
    fireEvent.click(getByRole("button", { name: /^Ask/ }));
    getByRole("dialog", { name: "Proceed?" });
    rerender(
      <AnvilEditor store={createEditorStore(q)} toolbar={{ end: <Ask /> }} />,
    );
    await settle();
    expect(queryByRole("dialog")).toBeNull();
    expect(getByRole("button", { name: /^Ask/ }).textContent).toBe("Ask false");
    await expect.poll(notices).toBe("");
  });

  it("keeps a dialog open on a click outside when asked to", async () => {
    const onClose = vi.fn();
    const { getByRole } = render(
      <Dialog title="Draft" onClose={onClose} closeOnOutsideClick={false}>
        <p>Unsaved text</p>
      </Dialog>,
    );
    await afterTimers();
    clickOverlay();
    await afterTimers();
    expect(getByRole("dialog", { name: "Draft" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
