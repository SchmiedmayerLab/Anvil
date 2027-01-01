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
  waitFor,
  within,
} from "@testing-library/react";
import {
  StrictMode,
  useLayoutEffect,
  useState,
  type ComponentProps,
} from "react";
import { flushSync } from "react-dom";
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
    expect(first.doc().title).toBe("Two");
    expect(second.doc().title).not.toBe("Edited");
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
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
      expect(title()).toBe("One");
      act(undo);
    };

    // The history list, hidden.
    await openByKey(utils, "Undo");
    await hide(
      () => host.setAttribute("hidden", ""),
      () => host.removeAttribute("hidden"),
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
    await hide(
      () => {
        root.checkVisibility = () => false;
        host.style.display = "none";
      },
      () => {
        Reflect.deleteProperty(root, "checkVisibility");
        host.style.display = "";
      },
    );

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
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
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
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(title()).toBe("Check-in");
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
