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
  Dialog as GroveDialog,
  DialogContent,
  DialogTitle,
} from "@schmiedmayerlab/grove-design-system/components/Dialog";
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
  within,
} from "@testing-library/react";
import {
  StrictMode,
  useLayoutEffect,
  useState,
  type ComponentProps,
} from "react";
import { flushSync } from "react-dom";
import {
  AnvilEditor,
  defaultPlugins,
  Dialog,
  definePlugin,
  useEditor,
  type AnvilEditorProps,
} from "../src";
import { defined } from "../src/assert";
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

  it("apply without focus to the editor used last", () => {
    const first = setup();
    const second = setup();
    rename(first.store, "One");
    rename(second.store, "Two");
    const undo = () =>
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    fireEvent.pointerDown(within(second.container).getByRole("tree"));
    undo();
    expect(second.doc().title).not.toBe("Two");
    expect(first.doc().title).toBe("One");
    fireEvent.pointerDown(within(first.container).getByRole("tree"));
    undo();
    expect(first.doc().title).not.toBe("One");
  });

  it("apply without focus to the editor used last that is still on the page", () => {
    const [first, second, third] = [setup(), setup(), setup()];
    for (const { store } of [first, second, third]) rename(store, "Edited");
    for (const { container } of [second, third])
      fireEvent.pointerDown(within(container).getByRole("tree"));
    third.unmount();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect([first, second].map(({ doc }) => doc().title)).toEqual([
      "Edited",
      expect.not.stringMatching("Edited"),
    ]);
  });

  it("leave a key without focus to the host after the editor used last got another store", () => {
    const [first, second] = [setup(), setup()];
    fireEvent.pointerDown(within(first.container).getByRole("tree"));
    const other = createEditorStore(q);
    rename(other, "Edited");
    first.rerender(<AnvilEditor store={other} />);
    const undo = () =>
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(undo()).toBe(true);
    expect(other.questionnaire().title).toBe("Edited");
    fireEvent.pointerDown(within(first.container).getByRole("tree"));
    expect(undo()).toBe(false);
    expect(other.questionnaire().title).not.toBe("Edited");
    expect(second.doc().title).toBe("Check-in");
  });

  it("leave the editor around another one unused when the inner one is used", () => {
    const Outer = ({ inner }: { inner: EditorStore }) => (
      <AnvilEditor
        store={outer}
        toolbar={{ end: <AnvilEditor store={inner} /> }}
      />
    );
    const outer = createEditorStore(q);
    const first = createEditorStore(q);
    const { rerender, getAllByRole } = render(<Outer inner={first} />);
    rename(outer, "Edited");
    fireEvent.pointerDown(at(getAllByRole("tree"), 0));
    const second = createEditorStore(q);
    rename(second, "Edited");
    rerender(<Outer inner={second} />);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(outer.questionnaire().title).toBe("Edited");
    expect(second.questionnaire().title).toBe("Edited");
  });

  it("leave the editor around another one unused when the inner one asks", async () => {
    const Outer = ({ inner }: { inner: EditorStore }) => (
      <AnvilEditor
        store={outer}
        toolbar={{
          end: <AnvilEditor store={inner} toolbar={{ end: <AskButton /> }} />,
        }}
      />
    );
    const outer = createEditorStore(q);
    const { rerender, getByRole } = render(
      <Outer inner={createEditorStore(q)} />,
    );
    rename(outer, "Edited");
    fireEvent.click(getByRole("button", { name: "Ask" }));
    await screen.findByRole("dialog", { name: "Go?" });
    rerender(<Outer inner={createEditorStore(q)} />);
    await afterTimers();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(outer.questionnaire().title).toBe("Edited");
  });

  it("leave the editor around another one alone in the inner one's notices", async () => {
    const outer = createEditorStore(q);
    const inner = createEditorStore(q);
    render(
      <AnvilEditor
        store={outer}
        toolbar={{ end: <AnvilEditor store={inner} /> }}
      />,
    );
    rename(outer, "Edited");
    rename(inner, "Inner");
    act(() => inner.undo());
    const redo = await screen.findByRole("button", { name: "Redo" });
    redo.focus();
    fireEvent.keyDown(redo, { key: "z", ctrlKey: true });
    expect(outer.questionnaire().title).toBe("Edited");
  });

  it("leave a key without focus to the host after another store came while the focus stayed", () => {
    const [first] = [setup(), setup()];
    const preview = within(first.container).getByRole("button", {
      name: "Preview",
    });
    preview.focus();
    const other = createEditorStore(q);
    rename(other, "Edited");
    first.rerender(<AnvilEditor store={other} />);
    preview.blur();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(other.questionnaire().title).toBe("Edited");
  });

  it("apply without focus to an editor that took a key with another store", () => {
    const [first] = [setup(), setup()];
    const preview = within(first.container).getByRole("button", {
      name: "Preview",
    });
    preview.focus();
    const other = createEditorStore(q);
    rename(other, "Edited");
    first.rerender(<AnvilEditor store={other} />);
    fireEvent.keyDown(preview, { key: "z", ctrlKey: true });
    expect(other.questionnaire().title).toBe("Check-in");
    preview.blur();
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(other.questionnaire().title).toBe("Edited");
  });

  it("apply without focus to the only editor, also in strict mode", () => {
    const store = createEditorStore(q);
    rename(store, "Edited");
    render(
      <StrictMode>
        <AnvilEditor store={store} />
      </StrictMode>,
    );
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(store.questionnaire().title).toBe("Check-in");
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(store.questionnaire().title).toBe("Edited");
  });

  it("apply without focus to another store whose toolbar field took the focus", () => {
    const { rerender } = setup();
    const other = createEditorStore(q);
    rename(other, "Edited");
    rerender(
      <AnvilEditor
        store={other}
        toolbar={{ end: <input aria-label="Search" autoFocus /> }}
      />,
    );
    const search = screen.getByLabelText("Search");
    expect(document.activeElement).toBe(search);
    search.blur();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(other.questionnaire().title).toBe("Check-in");
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(other.questionnaire().title).toBe("Edited");
  });

  it("apply without focus to another store after a key on a control that kept the focus", () => {
    const toolbar = { end: <button type="button">Host</button> };
    const { rerender } = setup(q, { toolbar });
    const host = screen.getByRole("button", { name: "Host" });
    host.focus();
    const other = createEditorStore(q);
    rename(other, "Edited");
    rerender(<AnvilEditor store={other} toolbar={toolbar} />);
    fireEvent.keyDown(host, { key: "Enter" });
    host.blur();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(other.questionnaire().title).toBe("Check-in");
  });

  it("apply without focus to the inner editor after a key on its notice", async () => {
    const outer = createEditorStore(q);
    const inner = createEditorStore(q);
    render(
      <AnvilEditor
        store={outer}
        toolbar={{ end: <AnvilEditor store={inner} /> }}
      />,
    );
    rename(inner, "Inner");
    act(() => inner.undo());
    const redo = await screen.findByRole("button", { name: "Redo" });
    redo.focus();
    fireEvent.keyDown(redo, { key: "Enter" });
    redo.blur();
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(inner.questionnaire().title).toBe("Inner");
  });

  it("apply without focus to the inner editor after a key on its notice that follows a pointer in the outer one", async () => {
    const outer = createEditorStore(q);
    const inner = createEditorStore(q);
    render(
      <AnvilEditor
        store={outer}
        toolbar={{ end: <AnvilEditor store={inner} /> }}
      />,
    );
    rename(inner, "Inner");
    act(() => inner.undo());
    const redo = await screen.findByRole("button", { name: "Redo" });
    redo.focus();
    fireEvent.pointerDown(
      defined(document.querySelector(".anvil-editor"), "the outer editor"),
    );
    fireEvent.keyDown(redo, { key: "ArrowDown" });
    redo.blur();
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(inner.questionnaire().title).toBe("Inner");
  });

  it("apply without focus to an editor that a host mounts during a key and that takes the focus", () => {
    const first = createEditorStore(q);
    const second = createEditorStore(q);
    for (const store of [first, second]) rename(store, "Edited");
    const Host = () => {
      const [shown, setShown] = useState(false);
      useLayoutEffect(() => {
        const listener = (event: KeyboardEvent) => {
          // A host that shows the editor before the key reaches the page.
          // eslint-disable-next-line @eslint-react/dom-no-flush-sync
          if (event.key === "Enter") flushSync(() => setShown(true));
        };
        window.addEventListener("keydown", listener, true);
        return () => window.removeEventListener("keydown", listener, true);
      }, []);
      return (
        <>
          <AnvilEditor
            store={first}
            toolbar={{ end: <input aria-label="First field" /> }}
          />
          {shown && (
            <AnvilEditor
              store={second}
              toolbar={{
                end: <input aria-label="Second field" autoFocus />,
              }}
            />
          )}
        </>
      );
    };
    render(<Host />);
    const field = screen.getByLabelText("First field");
    field.focus();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByLabelText("Second field"));
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect([first, second].map((store) => store.questionnaire().title)).toEqual(
      ["Edited", "Check-in"],
    );
  });

  it("apply without focus to the editor used last with its store when a later one has another store", () => {
    const first = setup();
    const second = setup();
    rename(first.store, "Edited");
    fireEvent.pointerDown(first.root());
    fireEvent.pointerDown(second.root());
    second.rerender(<AnvilEditor store={createEditorStore(q)} />);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(first.doc().title).toBe("Check-in");
  });

  it("apply without focus to the editor that a key moved the focus into", () => {
    const second = setup();
    const toolbar = {
      end: (
        <button
          type="button"
          onKeyDown={() =>
            within(second.container).getByLabelText("Title").focus()
          }
        >
          Host
        </button>
      ),
    };
    const first = setup(q, { toolbar });
    for (const { store } of [first, second]) rename(store, "Edited");
    const host = screen.getByRole("button", { name: "Host" });
    host.focus();
    fireEvent.keyDown(host, { key: "Enter" });
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect([first, second].map(({ doc }) => doc().title)).toEqual([
      "Edited",
      "Check-in",
    ]);
  });

  it("apply without focus to the editor that an undo shortcut moved the focus into", () => {
    const second = setup();
    const toolbar = {
      end: (
        <button
          type="button"
          onKeyDown={() =>
            within(second.container).getByLabelText("Title").focus()
          }
        >
          Host
        </button>
      ),
    };
    const first = setup(q, { toolbar });
    for (const { store } of [first, second]) rename(store, "Edited");
    const host = screen.getByRole("button", { name: "Host" });
    host.focus();
    fireEvent.keyDown(host, { key: "z", ctrlKey: true });
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect([first, second].map(({ doc }) => doc().title)).toEqual([
      "Check-in",
      "Check-in",
    ]);
  });

  it("apply without focus to the editor that a host's capture handler moved the focus into", () => {
    const [first, second] = [createEditorStore(q), createEditorStore(q)];
    const { container } = render(
      <div
        onKeyDownCapture={(event) => {
          if (event.key === "Enter")
            defined(
              container.querySelectorAll<HTMLElement>(".anvil-editor")[1],
              "the second editor",
            )
              .querySelector<HTMLElement>("input")
              ?.focus();
        }}
      >
        <AnvilEditor
          store={first}
          toolbar={{ end: <button type="button">Host</button> }}
        />
        <AnvilEditor store={second} />
      </div>,
    );
    rename(second, "Edited");
    const host = screen.getByRole("button", { name: "Host" });
    host.focus();
    fireEvent.keyDown(host, { key: "Enter" });
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(second.questionnaire().title).toBe("Check-in");
  });

  it("apply without focus to the editor that a host's window listener moved the focus into", () => {
    let target: HTMLElement | undefined;
    const listener = (event: KeyboardEvent) => {
      if (event.key === "z") target?.focus();
    };
    window.addEventListener("keydown", listener, true);
    try {
      const second = setup();
      const first = setup(q, {
        toolbar: { end: <button type="button">Host</button> },
      });
      target = within(second.container).getByLabelText("Title");
      for (const { store } of [first, second]) rename(store, "Edited");
      const host = screen.getByRole("button", { name: "Host" });
      host.focus();
      fireEvent.keyDown(host, { key: "z", ctrlKey: true });
      target = undefined;
      act(() => (document.activeElement as HTMLElement | null)?.blur());
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
      expect([first, second].map(({ doc }) => doc().title)).toEqual([
        "Check-in",
        "Check-in",
      ]);
    } finally {
      window.removeEventListener("keydown", listener, true);
    }
  });

  /**
   * Opens the undo list with the button at `button` in the viewport, inside an element that moves
   * fixed content by `offset` and scales it by `scale`, with a list `height` pixels high.
   */
  const openHistory = (
    button: { left: number; top: number },
    {
      offset = [0, 0],
      scale = 1,
      height = 30,
      clip,
    }: {
      offset?: number[];
      scale?: number;
      height?: number;
      /** An element around the editor with this rectangle and these computed styles. */
      clip?: { top: number; bottom: number; style?: Record<string, string> };
    } = {},
  ) => {
    const { store, button: find, container } = setup();
    rename(store, "Edited");
    const at = { ...button };
    const geometry = { offset, scale, height };
    const around: Record<string, string> = clip?.style ?? {
      transform: `scale(${scale})`,
      "overflow-x": "clip",
      "overflow-y": "clip",
    };
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const style = computed(element);
      if (!clip || element !== container) return style;
      const value = (property: string) =>
        around[property] ?? style.getPropertyValue(property);
      return new Proxy(style, {
        get: (target, property) => {
          if (property === "getPropertyValue") return value;
          // Also as a property, such as `overflowX` for `overflow-x`.
          if (typeof property === "string") {
            const name = property.replaceAll(
              /[A-Z]/g,
              (c) => `-${c.toLowerCase()}`,
            );
            if (name in around) return around[name];
          }
          const result: unknown = Reflect.get(target, property);
          return typeof result === "function" ?
              (result as (...args: unknown[]) => unknown).bind(target)
            : result;
        },
      });
    });
    const rects = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (clip && this === container)
          return DOMRect.fromRect({
            x: 0,
            y: clip.top,
            width: innerWidth,
            height: clip.bottom - clip.top,
          });
        if (!this.classList.contains("anvil-history-menu"))
          return DOMRect.fromRect({
            x: at.left,
            y: at.top,
            width: 30,
            height: 30,
          });
        const [x = 0, y = 0] = geometry.offset;
        const shown = Math.min(
          geometry.height,
          Number.parseFloat(this.style.maxHeight) || geometry.height,
        );
        return DOMRect.fromRect({
          x: x + geometry.scale * Number.parseFloat(this.style.left),
          y: y + geometry.scale * Number.parseFloat(this.style.top),
          width: 240 * geometry.scale,
          height: shown * geometry.scale,
        });
      });
    fireEvent.mouseEnter(defined(find(/^Undo/).parentElement, "the history"));
    const menu = defined(
      container.querySelector<HTMLElement>(".anvil-history-menu"),
      "the history list",
    );
    const placed = () => [
      menu.style.left,
      menu.style.top,
      menu.style.maxHeight,
      menu.dataset.side,
    ];
    return { around, at, geometry, placed, rects };
  };

  it("places the history list below its button", () => {
    const { placed } = openHistory({ left: 10, top: 20 });
    expect(placed()).toEqual([
      "10px",
      "50px",
      `${innerHeight - 50}px`,
      "bottom",
    ]);
  });

  it("places the history list below its button inside an element that moves and scales it", () => {
    const { placed } = openHistory(
      { left: 10, top: 400 },
      { offset: [100, 20], scale: 0.8 },
    );
    expect(placed()).toEqual([
      "-112.5px",
      "512.5px",
      `${(innerHeight - 430) / 0.8}px`,
      "bottom",
    ]);
  });

  it("places the history list above its button where more room is, as high as the room", () => {
    const { placed } = openHistory(
      { left: 10, top: innerHeight - 60 },
      { height: 2000 },
    );
    expect(placed()).toEqual(["10px", "0px", `${innerHeight - 60}px`, "top"]);
  });

  const nextFrame = () =>
    act(() => {
      vi.advanceTimersToNextFrame();
    });

  it("places the history list again when its height changes above the button", () => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    const { geometry, placed } = openHistory(
      { left: 10, top: innerHeight - 60 },
      { height: 300 },
    );
    expect(placed()[1]).toBe(`${innerHeight - 360}px`);
    geometry.height = 200;
    nextFrame();
    expect(placed()[1]).toBe(`${innerHeight - 260}px`);
  });

  it("places the history list again when a change around the editor moves it", () => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    const { geometry, placed } = openHistory({ left: 10, top: 20 });
    geometry.offset = [50, 120];
    nextFrame();
    expect(placed().slice(0, 2)).toEqual(["-40px", "-70px"]);
  });

  it("opens the history list where a clipping element around the editor leaves more room", () => {
    const { placed } = openHistory(
      { left: 10, top: 566 },
      { clip: { top: 560, bottom: 800 }, height: 288 },
    );
    expect(placed().slice(2)).toEqual([
      `${Math.min(800, innerHeight) - 596}px`,
      "bottom",
    ]);
  });

  it("opens the history list where an element around the editor with an individual transform leaves more room", () => {
    const { placed } = openHistory(
      { left: 10, top: 568 },
      {
        clip: {
          top: 560,
          bottom: 800,
          style: {
            translate: "0px",
            "overflow-x": "clip",
            "overflow-y": "clip",
          },
        },
        height: 300,
      },
    );
    expect(placed().slice(2)).toEqual([`${innerHeight - 598}px`, "bottom"]);
  });

  it("limits the history list only on the axis that an element around the editor clips", () => {
    const { placed } = openHistory(
      { left: 10, top: 8 },
      {
        clip: {
          top: 0,
          bottom: 56,
          style: {
            transform: "scale(1)",
            "overflow-x": "clip",
            "overflow-y": "visible",
          },
        },
        height: 100,
      },
    );
    expect(placed().slice(2)).toEqual([`${innerHeight - 38}px`, "bottom"]);
  });

  it("places the history list again when the area it shows in changes", () => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    const { around, placed } = openHistory(
      { left: 10, top: 568 },
      {
        clip: {
          top: 560,
          bottom: 800,
          style: {
            transform: "translateZ(0)",
            "overflow-x": "visible",
            "overflow-y": "visible",
          },
        },
        height: 300,
      },
    );
    expect(placed()[3]).toBe("top");
    around["overflow-x"] = around["overflow-y"] = "clip";
    nextFrame();
    expect(placed().slice(2)).toEqual([`${innerHeight - 598}px`, "bottom"]);
  });

  it("keeps the history list within the right edge of the viewport", () => {
    const { placed } = openHistory({ left: innerWidth - 80, top: 20 });
    expect(placed()[0]).toBe(`${innerWidth - 240}px`);
  });

  it("moves the history list with its button", () => {
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    const { at, placed } = openHistory({ left: 10, top: 20 });
    at.left = 200;
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(placed().slice(0, 2)).toEqual(["200px", "50px"]);
  });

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

  it("apply without focus to the editor that a step's callback moved the focus to", () => {
    const previews = () => screen.getAllByRole("button", { name: "Preview" });
    const [first, second] = [createEditorStore(q), createEditorStore(q)];
    rename(first, "Edited");
    rename(second, "Edited");
    render(
      <>
        <AnvilEditor store={first} onChange={() => at(previews(), 1).focus()} />
        <AnvilEditor store={second} />
      </>,
    );
    const preview = at(previews(), 0);
    preview.focus();
    fireEvent.keyDown(preview, { key: "z", ctrlKey: true });
    expect(document.activeElement).toBe(at(previews(), 1));
    at(previews(), 1).blur();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect([first, second].map((store) => store.questionnaire().title)).toEqual(
      ["Check-in", "Check-in"],
    );
  });

  it("leave a key without focus to the host while no editor of several was used", () => {
    const [first, second] = [setup(), setup()];
    for (const { store } of [first, second]) rename(store, "Edited");
    const undo = () =>
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(undo()).toBe(true);
    second.unmount();
    expect(undo()).toBe(false);
    expect(first.doc().title).not.toBe("Edited");
  });

  it("apply to the inner editor whose field took the focus when both appeared", () => {
    const inner = createEditorStore(q);
    const { store, doc, getByLabelText } = setup(q, {
      toolbar: {
        end: (
          <AnvilEditor
            store={inner}
            toolbar={{ end: <input aria-label="Search" autoFocus /> }}
          />
        ),
      },
    });
    for (const each of [store, inner]) rename(each, "Edited");
    getByLabelText("Search").blur();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(doc().title).toBe("Edited");
    expect(inner.questionnaire().title).not.toBe("Edited");
  });

  it("follow the action of a notice", async () => {
    const [first, second] = [setup(), setup()];
    for (const { store } of [first, second]) rename(store, "Edited");
    act(() => second.store.undo());
    fireEvent.pointerDown(within(first.container).getByRole("tree"));
    fireEvent.click(
      await within(second.container).findByRole("button", { name: "Redo" }),
    );
    expect(second.doc().title).toBe("Edited");
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(first.doc().title).toBe("Edited");
    expect(second.doc().title).not.toBe("Edited");
  });

  it("stay with the editor used last when the host undoes in another", () => {
    const [first, second] = [setup(), setup()];
    for (const { store } of [first, second]) rename(store, "Edited");
    act(() => first.store.undo());
    fireEvent.pointerDown(within(first.container).getByRole("tree"));
    act(() => second.store.undo());
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(first.doc().title).toBe("Edited");
    expect(second.doc().title).not.toBe("Edited");
  });

  it("apply to an editor whose toolbar took the focus when it appeared", () => {
    const first = setup();
    const second = setup(q, {
      toolbar: { end: <input aria-label="Search" autoFocus /> },
    });
    for (const { store } of [first, second]) rename(store, "Edited");
    second.getByLabelText("Search").blur();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(first.doc().title).toBe("Edited");
    expect(second.doc().title).not.toBe("Edited");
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
    await settle();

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
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(store.questionnaire().title).toBe("Edited");
  });

  it("apply without focus beside host dialogs that are closed or not modal", () => {
    const store = createEditorStore(q);
    render(
      <>
        <dialog aria-modal="true" aria-label="Closed" />
        <GroveDialog open modal={false}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Open</DialogTitle>
          </DialogContent>
        </GroveDialog>
        <AnvilEditor store={store} />
      </>,
    );
    rename(store, "Edited");
    expect(screen.getByRole("dialog", { name: "Open" })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(store.questionnaire().title).toBe("Check-in");
  });
  it("apply without focus to a shown editor only", () => {
    const Tabs = ({ shown }: { shown: "first" | "second" }) => (
      <>
        <div hidden={shown !== "first"}>
          <AnvilEditor store={first} />
        </div>
        <div aria-hidden={shown !== "second"}>
          <AnvilEditor store={second} />
        </div>
      </>
    );
    const [first, second] = [createEditorStore(q), createEditorStore(q)];
    for (const store of [first, second]) rename(store, "Edited");
    const { rerender, getAllByRole } = render(<Tabs shown="first" />);
    fireEvent.pointerDown(at(getAllByRole("tree"), 0));
    rerender(<Tabs shown="second" />);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(first.questionnaire().title).toBe("Edited");
    expect(second.questionnaire().title).toBe("Check-in");

    // Hidden by a style, which only a browser can tell.
    rerender(<Tabs shown="first" />);
    const root = defined(
      at(getAllByRole("tree", { hidden: true }), 0).closest<HTMLElement>(
        ".anvil-editor",
      ),
      "the first editor",
    );
    Object.defineProperty(root, "checkVisibility", {
      // Hidden by `visibility: hidden`, which the browser checks only when asked.
      value: (options?: CheckVisibilityOptions) =>
        options?.visibilityProperty !== true,
    });
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(first.questionnaire().title).toBe("Edited");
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
    const { store, doc } = setup();
    const press = () =>
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(press()).toBe(true);
    rename(store, "Edited");
    const handle = (event: Event) => event.preventDefault();
    window.addEventListener("keydown", handle, { capture: true });
    press();
    window.removeEventListener("keydown", handle, { capture: true });
    expect(doc().title).toBe("Edited");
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
  const history = (
    { container }: { container: HTMLElement },
    kind: "Undo" | "Redo",
  ) =>
    defined(
      within(container).getByRole("button", {
        name: new RegExp(`^${kind} \\(`),
      }).parentElement,
      "the history control",
    );

  it("moves the focus into a list that hovering opened", () => {
    const utils = setup();
    rename(utils.store, "One");
    const undo = history(utils, "Undo");
    (query(undo, "button") as HTMLElement).focus();
    fireEvent.mouseEnter(undo);
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    const entry = utils.getByRole("menuitem");
    expect(document.activeElement).toBe(entry);
    // The list stays while the keyboard is in it.
    fireEvent.mouseLeave(undo);
    expect(document.activeElement).toBe(entry);
    // No step is left to undo, so the focus goes to Redo.
    fireEvent.click(entry);
    expect(document.activeElement).toBe(
      query(history(utils, "Redo"), "button"),
    );
  });

  it("ignores a held Enter or Space, which would undo and redo in turn", () => {
    const utils = setup();
    rename(utils.store, "One");
    const undo = query(history(utils, "Undo"), "button") as HTMLElement;
    undo.focus();
    // A browser activates a button on a key event that is not cancelled.
    expect(fireEvent.keyDown(undo, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(undo, { key: " ", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(undo, { key: "Enter" })).toBe(true);
  });

  it("shows one list at a time and closes it with Escape", () => {
    const utils = setup();
    rename(utils.store, "One");
    rename(utils.store, "Two");
    act(() => utils.store.undo());
    const undo = history(utils, "Undo");
    const redo = history(utils, "Redo");
    const menus = () =>
      utils.queryAllByRole("menu").map((menu) => menu.ariaLabel);
    // Nothing is open, so Escape is left to the host.
    expect(fireEvent.keyDown(undo, { key: "Escape" })).toBe(true);
    (query(undo, "button") as HTMLElement).focus();
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    fireEvent.mouseEnter(redo);
    expect(menus()).toEqual(["Undo history"]);
    expect(fireEvent.keyDown(undo, { key: "Escape" })).toBe(false);
    expect(menus()).toEqual([]);
    expect(document.activeElement).toBe(query(undo, "button"));
    fireEvent.mouseEnter(redo);
    expect(menus()).toEqual(["Redo history"]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(menus()).toEqual([]);
  });

  it("moves the focus to the other button after the last step", () => {
    const utils = setup();
    rename(utils.store, "One");
    const button = (kind: "Undo" | "Redo") =>
      query(history(utils, kind), "button") as HTMLElement;
    button("Undo").focus();
    fireEvent.click(button("Undo"));
    expect(document.activeElement).toBe(button("Redo"));
    fireEvent.click(button("Redo"));
    expect(document.activeElement).toBe(button("Undo"));
  });

  it("moves the focus to the other button after the last step by keyboard", () => {
    const utils = setup();
    rename(utils.store, "One");
    const button = (kind: "Undo" | "Redo") =>
      query(history(utils, kind), "button") as HTMLElement;
    button("Undo").focus();
    fireEvent.keyDown(button("Undo"), { key: "z", ctrlKey: true });
    expect(utils.doc().title).toBe("Check-in");
    expect(document.activeElement).toBe(button("Redo"));
    fireEvent.keyDown(button("Redo"), {
      key: "z",
      metaKey: true,
      shiftKey: true,
    });
    expect(utils.doc().title).toBe("One");
    expect(document.activeElement).toBe(button("Undo"));
  });

  it("opens on hover while the keyboard is in the list of another editor", () => {
    const [first, second] = [setup(), setup()];
    for (const { store } of [first, second]) rename(store, "One");
    const undo = history(first, "Undo");
    (query(undo, "button") as HTMLElement).focus();
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    fireEvent.mouseEnter(history(second, "Undo"));
    expect(within(second.container).getByRole("menu")).toBeTruthy();
  });

  it("tells its lists from those of an editor inside its toolbar", () => {
    const inner = createEditorStore(q);
    const outer = setup(q, { toolbar: { end: <AnvilEditor store={inner} /> } });
    rename(outer.store, "One");
    rename(inner, "Inner");
    const [outerUndo, innerUndo] = screen
      .getAllByRole("button", { name: /^Undo \(/ })
      .map((button) => defined(button.parentElement, "the history control"));
    const innerControl = defined(innerUndo, "the inner control");
    const outerControl = defined(outerUndo, "the outer control");
    (query(innerControl, "button") as HTMLElement).focus();
    fireEvent.keyDown(innerControl, { key: "ArrowDown" });
    fireEvent.mouseEnter(outerControl);
    expect(within(outerControl).getByRole("menu")).toBeTruthy();
    fireEvent.mouseLeave(outerControl);

    // With no step left in either list, the focus does not go to the inner editor.
    fireEvent.keyDown(outerControl, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
    act(() => outer.store.load(q, { resetHistory: true }));
    expect(innerControl.contains(document.activeElement)).toBe(false);
  });

  it("leaves Escape to the host when the focus is outside the editor", () => {
    const utils = setup();
    rename(utils.store, "One");
    const field = document.createElement("input");
    document.body.append(field);
    try {
      field.focus();
      fireEvent.mouseEnter(history(utils, "Undo"));
      expect(utils.getByRole("menu")).toBeTruthy();
      expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(true);
      expect(utils.queryByRole("menu")).toBeNull();
      fireEvent.mouseEnter(history(utils, "Undo"));
      const tree = utils.getByRole("tree");
      expect(fireEvent.keyDown(tree, { key: "Escape" })).toBe(false);
      expect(utils.queryByRole("menu")).toBeNull();
    } finally {
      field.remove();
    }
  });

  it("takes the focus back only when the focused step disappears", () => {
    const [first, second] = [setup(), setup()];
    rename(first.store, "One");
    rename(first.store, "Two");
    rename(second.store, "Edited");
    const undo = history(first, "Undo");
    (query(undo, "button") as HTMLElement).focus();
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    fireEvent.keyDown(undo, { key: "End" });
    fireEvent.click(document.activeElement as HTMLElement);
    const redo = query(history(first, "Redo"), "button") as HTMLElement;
    expect(document.activeElement).toBe(redo);
    fireEvent.click(redo);
    redo.blur();
    fireEvent.pointerDown(within(second.container).getByRole("tree"));
    fireEvent.mouseEnter(undo);
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(first.doc().title).toBe("One");
    expect(second.doc().title).not.toBe("Edited");
  });

  it("leaves the focus where the host moved it when a step is chosen", () => {
    const field = document.createElement("input");
    document.body.append(field);
    try {
      const utils = setup(q, { onChange: () => field.focus() });
      rename(utils.store, "One");
      rename(utils.store, "Two");
      field.blur();
      const undo = history(utils, "Undo");
      (query(undo, "button") as HTMLElement).focus();
      fireEvent.keyDown(undo, { key: "ArrowDown" });
      fireEvent.click(document.activeElement as HTMLElement);
      expect(utils.doc().title).toBe("One");
      expect(document.activeElement).toBe(field);
    } finally {
      field.remove();
    }
  });

  it("does not take the focus later for a list the host kept from opening", () => {
    const field = document.createElement("input");
    document.body.append(field);
    const takeFocus = () => field.focus();
    try {
      const utils = setup();
      rename(utils.store, "One");
      const undo = history(utils, "Undo");
      (query(undo, "button") as HTMLElement).focus();
      window.addEventListener("keydown", takeFocus);
      fireEvent.keyDown(undo, { key: "ArrowDown" });
      window.removeEventListener("keydown", takeFocus);
      expect(document.activeElement).toBe(field);
      fireEvent.mouseEnter(undo);
      expect(document.activeElement).toBe(field);
    } finally {
      window.removeEventListener("keydown", takeFocus);
      field.remove();
    }
  });

  it("keeps the focus when a shortcut removes the focused step", () => {
    const utils = setup();
    rename(utils.store, "One");
    rename(utils.store, "Two");
    const undo = history(utils, "Undo");
    (query(undo, "button") as HTMLElement).focus();
    fireEvent.keyDown(undo, { key: "ArrowDown" });
    fireEvent.keyDown(undo, { key: "End" });
    act(() => utils.store.undo());
    expect(document.activeElement).toBe(utils.getByRole("menuitem"));
    act(() => utils.store.undo());
    expect(document.activeElement).toBe(
      query(history(utils, "Redo"), "button"),
    );
    act(() => utils.store.redo());
    expect(utils.queryByRole("menu")).toBeNull();
  });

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
    expect(menu.textContent).toContain("2 older steps not shown");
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
    expect(redoMenu.textContent).not.toContain("not shown");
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
