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
} from "@schmiedmayerlab/anvil-core";
import {
  AnvilEditor,
  defaultPlugins,
  definePlugin,
} from "@schmiedmayerlab/anvil-react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { FileActions } from "../src/FileActions";

afterEach(() => {
  // The clipboard mock is an own property that restoreAllMocks does not undo.
  Reflect.deleteProperty(navigator, "clipboard");
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Check-in",
  item: [
    { linkId: "mood", type: "string", text: "Mood?" },
    { linkId: "sleep", type: "decimal", text: "Sleep?" },
  ],
};

/** Raises the number of errors a questionnaire's name asks for, e.g. `e2`. */
const issuesPlugin = definePlugin({
  id: "issues",
  validators: [
    ({ questionnaire }) =>
      Array.from(
        { length: Number(/^e(\d)$/.exec(questionnaire.name ?? "")?.[1] ?? 0) },
        (_, i) => ({
          severity: "error" as const,
          code: "test.error",
          message: `Error ${i + 1}`,
          path: "Questionnaire",
        }),
      ),
  ],
});

const plugins = [...defaultPlugins, issuesPlugin];

const setup = (questionnaire: Questionnaire = q) => {
  const store = createEditorStore(questionnaire);
  const utils = render(
    <AnvilEditor
      store={store}
      plugins={plugins}
      toolbar={{ end: <FileActions /> }}
    />,
  );
  const button = (name: string) => utils.getByRole("button", { name });
  const notices = () =>
    document.querySelector("[data-sonner-toaster]")?.textContent ?? "";
  const doc = () => toQuestionnaire(store.getState().document);
  return { ...utils, store, button, notices, doc };
};

/** The open dialog with this name. */
const dialogNamed = async (name: string) => {
  await settle();
  const dialog = screen.queryByRole("dialog", { name });
  if (!dialog) throw new Error(`Missing the dialog ${name}`);
  return dialog;
};

const buttonIn = (dialog: HTMLElement, label: string) => {
  const button = [...dialog.querySelectorAll("button")].find(
    (b) => b.textContent === label || b.getAttribute("aria-label") === label,
  );
  if (!button) throw new Error(`Missing the ${label} button`);
  return button;
};

const settle = () => act(() => Promise.resolve());

const paste = async (
  utils: ReturnType<typeof setup>,
  text: string,
): Promise<HTMLElement> => {
  fireEvent.click(utils.button("Paste"));
  const dialog = await dialogNamed("Paste Questionnaire JSON");
  fireEvent.change(within(dialog).getByLabelText("Questionnaire JSON"), {
    target: { value: text },
  });
  fireEvent.click(buttonIn(dialog, "Import"));
  return dialog;
};

const jsonFile = (name: string, text: string): File => {
  const file = new File([text], name, { type: "application/fhir+json" });
  Object.defineProperty(file, "text", { value: () => Promise.resolve(text) });
  return file;
};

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

describe("new, download and copy", () => {
  it("starts a new questionnaire after asking when the current one has items", async () => {
    const { button, doc } = setup();
    const answer = async (label: string) => {
      fireEvent.click(button("New"));
      const dialog = await dialogNamed("Start a new questionnaire?");
      expect(dialog.textContent).toContain("Undo brings the current one back.");
      fireEvent.click(buttonIn(dialog, label));
      await settle();
    };
    await answer("Cancel");
    expect(doc().item).toHaveLength(2);
    await answer("New questionnaire");
    expect(doc().item).toBeUndefined();
    expect(doc().title).toBe("Untitled questionnaire");
    fireEvent.click(button("New"));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("downloads the questionnaire, asking first when it has errors, and releases the URL", async () => {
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
    const clicked: Array<{ download: string; href: string }> = [];
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push({ download: this.download, href: this.href });
      });
    const { button, store } = setup({ ...q, name: "e1" });
    const rename = (name: string) =>
      act(() =>
        store.updateRoot((d) => {
          d.name = name;
        }),
      );
    const decline = async (message: string) => {
      fireEvent.click(button("Download"));
      const dialog = await dialogNamed("Download anyway?");
      expect(dialog.textContent).toContain(message);
      fireEvent.click(buttonIn(dialog, "Cancel"));
      await settle();
    };
    await decline("This questionnaire has 1 validation error.");
    rename("e2");
    await decline("This questionnaire has 2 validation errors.");
    expect(click).not.toHaveBeenCalled();
    rename("e0");
    fireEvent.click(button("Download"));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(click).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([
      { download: "e0.json", href: "blob:questionnaire" },
    ]);
    const blob = createObjectURL.mock.calls[0]?.[0];
    if (!blob) throw new Error("Expected a download blob");
    expect(blob.type).toBe("application/fhir+json");
    expect(JSON.parse(await blob.text())).toMatchObject({
      title: "Check-in",
      name: "e0",
    });
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
      "blob:questionnaire",
    );
  });

  it("copies the questionnaire JSON and says when that fails", async () => {
    const writeText = mockClipboard(true);
    const { button, notices } = setup();
    fireEvent.click(button("Copy JSON"));
    await settle();
    expect(JSON.parse(writeText.mock.calls[0]?.[0] ?? "")).toMatchObject({
      title: "Check-in",
    });
    await expect.poll(notices).toContain("Copied the questionnaire JSON");
    mockClipboard(false);
    fireEvent.click(button("Copy JSON"));
    await settle();
    await expect.poll(notices).toContain("Could not copy to the clipboard");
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
      {
        resource: {
          resourceType: "Questionnaire",
          status: "draft",
          item: [{ linkId: "only", type: "string" }],
        },
      },
    ],
  };

  it("reports invalid pasted JSON in the dialog and imports a valid questionnaire", async () => {
    const utils = setup();
    const dialog = await paste(utils, "{ not json");
    expect(dialog.querySelector('[role="alert"]')?.textContent).toMatch(/\S/);
    // The dialog states the reason, so no notice repeats it.
    expect(utils.notices()).toBe("");
    expect(utils.doc().title).toBe("Check-in");
    // Typing again clears the error; Cancel closes the dialog.
    fireEvent.change(within(dialog).getByLabelText("Questionnaire JSON"), {
      target: { value: "{}" },
    });
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    fireEvent.click(buttonIn(dialog, "Cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();

    await paste(utils, JSON.stringify({ ...q, title: "Pasted", item: [] }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(utils.doc().title).toBe("Pasted");
    await expect.poll(utils.notices).toContain("Imported pasted JSON");
    expect(utils.store.getHistory().undo[0]?.label).toBe(
      "Imported pasted JSON",
    );
  });

  it("keeps the dialog open with the reason when the editor refuses a questionnaire", async () => {
    const utils = setup();
    vi.spyOn(utils.store, "load").mockImplementation(() => {
      throw new TypeError("Refused for the test");
    });
    const dialog = await paste(utils, JSON.stringify({ ...q, title: "Other" }));
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(
      "Refused for the test",
    );
    expect(utils.doc().title).toBe("Check-in");
  });

  it("keeps the dialog open when the reason has no text", async () => {
    const utils = setup();
    vi.spyOn(utils.store, "load").mockImplementation(() => {
      throw new Error();
    });
    const dialog = await paste(utils, JSON.stringify(q));
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe(
      "unknown error",
    );
  });

  it("leaves partial and empty pastes to the text field", async () => {
    const utils = setup();
    fireEvent.click(utils.button("Paste"));
    const dialog = await dialogNamed("Paste Questionnaire JSON");
    const input =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    fireEvent.change(input, { target: { value: "{}" } });
    input.setSelectionRange(1, 1);
    const crlf = '{"resourceType":"Questionnaire",\r\n"status":"draft"}';
    expect(
      fireEvent.paste(input, { clipboardData: { getData: () => crlf } }),
    ).toBe(true);
    input.setSelectionRange(0, 1);
    expect(
      fireEvent.paste(input, { clipboardData: { getData: () => crlf } }),
    ).toBe(true);
    input.select();
    expect(
      fireEvent.paste(input, { clipboardData: { getData: () => "" } }),
    ).toBe(true);
    expect(input.value).toBe("{}");
    // Without a full paste, typed line breaks stay as typed.
    const typed = '{"resourceType":"Questionnaire",\n"status":"draft"}';
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.click(buttonIn(dialog, "Import"));
    expect(utils.store.text()).toBe(typed);
  });

  it("asks which questionnaire of a Bundle to open", async () => {
    const utils = setup();
    const choose = async (label: string) => {
      await paste(utils, JSON.stringify(bundle));
      const dialog = await dialogNamed("Choose a Questionnaire");
      expect(dialog.textContent).toContain(
        "The Bundle contains 4 Questionnaires.",
      );
      const choice = [
        ...dialog.querySelectorAll<HTMLButtonElement>("li > button"),
      ].find((b) => b.querySelector("strong")?.textContent === label);
      if (!choice) throw new Error(`Missing the choice ${label}`);
      fireEvent.click(choice);
    };
    const choices = async () => {
      await paste(utils, JSON.stringify(bundle));
      const dialog = await dialogNamed("Choose a Questionnaire");
      const texts = [...dialog.querySelectorAll("li > button")].map(
        (b) => b.textContent,
      );
      fireEvent.click(buttonIn(dialog, "Close"));
      return texts;
    };
    expect(await choices()).toEqual([
      "Titled2 items",
      "namedhttp://example.org/q, version 2, 0 items",
      "Questionnaire 30 items",
      "Questionnaire 41 item",
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
    // Closing the choice keeps the current questionnaire.
    expect(utils.doc().title).toBe("Check-in");

    await choose("Titled");
    await expect
      .poll(utils.notices)
      .toContain("Imported Titled from the Bundle");
    await choose("named");
    await expect
      .poll(utils.notices)
      .toContain("Imported named from the Bundle");
    await choose("Questionnaire 3");
    expect(utils.doc().id).toBe("ided");
    await expect.poll(utils.notices).toContain("Imported ided from the Bundle");
    await choose("Questionnaire 4");
    await expect
      .poll(utils.notices)
      .toContain("Imported a questionnaire from the Bundle");
    expect(utils.store.getHistory().undo[0]?.label).toBe(
      "Imported a questionnaire from the Bundle",
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    vi.spyOn(utils.store, "load").mockImplementationOnce(() => {
      throw new Error("too deep");
    });
    await choose("Titled");
    const dialog = await dialogNamed("Choose a Questionnaire");
    const alert = within(dialog).getByRole("alert");
    expect(alert.textContent).toBe("too deep");
    // Next to the choice that failed, which it describes.
    const choice = alert.closest("li")?.querySelector("button");
    expect(choice?.textContent).toContain("Titled");
    expect(choice?.getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("gives the focus back to the toolbar after a second dialog replaced the first", async () => {
    const { button } = setup();
    const trigger = button("Paste");
    trigger.focus();
    fireEvent.click(trigger);
    const pasteDialog = await dialogNamed("Paste Questionnaire JSON");
    fireEvent.change(within(pasteDialog).getByRole("textbox"), {
      target: { value: JSON.stringify(bundle) },
    });
    const importButton = buttonIn(pasteDialog, "Import");
    importButton.focus();
    fireEvent.click(importButton);
    const chooseDialog = await dialogNamed("Choose a Questionnaire");
    fireEvent.click(buttonIn(chooseDialog, "Close"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens a chosen file, keeps the questionnaire when the file is not one, and accepts the same name again", async () => {
    const { container, doc, button, notices } = setup();
    const input = container.querySelector<HTMLInputElement>("input[type=file]");
    if (!input) throw new Error("Expected a file picker");
    const click = vi.spyOn(input, "click").mockImplementation(() => undefined);
    fireEvent.click(button("Open"));
    expect(click).toHaveBeenCalledOnce();

    fireEvent.change(input, {
      target: {
        files: [jsonFile("file.json", '{"resourceType":"Patient"}')],
      },
    });
    await settle();
    await expect
      .poll(notices)
      .toMatch(/Could not import file\.json.*expected "Questionnaire"/);
    expect(doc().title).toBe("Check-in");
    // The picker is cleared so the same file name can be chosen again.
    expect(input.value).toBe("");

    fireEvent.change(input, {
      target: {
        files: [
          jsonFile("file.json", JSON.stringify({ ...q, title: "Fixed" })),
        ],
      },
    });
    await settle();
    expect(doc().title).toBe("Fixed");
    await expect.poll(notices).toContain("Imported file.json");
    fireEvent.change(input, { target: { files: [] } });
    await settle();
    expect(doc().title).toBe("Fixed");
  });

  it("says when a file cannot be read", async () => {
    const utils = setup();
    const file = new File(["{}"], "gone.json");
    vi.spyOn(file, "text").mockRejectedValue(new Error("not found"));
    fireEvent.drop(window, {
      dataTransfer: { types: ["Files"], files: [file] },
    });
    await expect
      .poll(utils.notices)
      .toContain("Could not read gone.json: not found");
    expect(utils.doc().title).toBe("Check-in");
  });

  it("opens a dropped file and shows where to drop it", async () => {
    const { doc, container } = setup();
    const overlay = () => container.querySelector(".app-drop-overlay");
    const editor = container.querySelector(".anvil-editor");
    if (!editor) throw new Error("Expected the editor");
    expect(fireEvent.dragOver(editor)).toBe(true);
    expect(
      fireEvent.dragOver(editor, { dataTransfer: { types: ["text/plain"] } }),
    ).toBe(true);
    expect(overlay()).toBeNull();
    expect(
      fireEvent.dragOver(editor, { dataTransfer: { types: ["Files"] } }),
    ).toBe(false);
    expect(overlay()?.textContent).toBe(
      "Drop a Questionnaire JSON file to open it",
    );
    const leave = (to: Element | null) => {
      const event = new Event("dragleave", { bubbles: true });
      Object.defineProperty(event, "relatedTarget", { value: to });
      fireEvent(editor, event);
    };
    // Moving between elements keeps the hint; leaving the window hides it.
    leave(editor.querySelector(".anvil-toolbar"));
    expect(overlay()).not.toBeNull();
    leave(null);
    expect(overlay()).toBeNull();

    expect(
      fireEvent.drop(editor, { dataTransfer: { types: ["text/plain"] } }),
    ).toBe(true);
    fireEvent.drop(editor, { dataTransfer: { types: ["Files"], files: [] } });
    await settle();
    expect(doc().title).toBe("Check-in");
    fireEvent.dragOver(editor, { dataTransfer: { types: ["Files"] } });
    fireEvent.drop(editor, {
      dataTransfer: {
        types: ["Files"],
        files: [
          jsonFile("dropped.json", JSON.stringify({ ...q, title: "Dropped" })),
        ],
      },
    });
    await settle();
    expect(doc().title).toBe("Dropped");
    expect(overlay()).toBeNull();
  });
});

describe("a file dropped while a dialog is open", () => {
  it("does not replace the questionnaire the dialog asks about", async () => {
    const { button, doc, container } = setup();
    fireEvent.click(button("New"));
    await dialogNamed("Start a new questionnaire?");
    fireEvent.dragOver(window, { dataTransfer: { types: ["Files"] } });
    expect(container.querySelector(".app-drop-overlay")).toBeNull();
    const dropped = JSON.stringify({ ...q, title: "Dropped" });
    // The browser must not open the file either.
    expect(
      fireEvent.drop(window, {
        dataTransfer: {
          types: ["Files"],
          files: [jsonFile("dropped.json", dropped)],
        },
      }),
    ).toBe(false);
    await settle();
    expect(doc().title).toBe("Check-in");
  });
});

describe("a file read that finishes later", () => {
  /** A file whose text arrives when `finish` is called, or whose read fails with `fail`. */
  const slowFile = (name: string, title: string) => {
    const file = new File([], name);
    let resolve: (text: string) => void;
    let reject: (error: Error) => void;
    const text = new Promise<string>((done, failed) => {
      resolve = done;
      reject = failed;
    });
    Object.defineProperty(file, "text", { value: () => text });
    const finish = () =>
      act(() => {
        resolve(JSON.stringify({ ...q, title }));
        return text;
      });
    const fail = () =>
      act(() => {
        reject(new Error("gone"));
        return text.catch(() => undefined);
      });
    return { file, finish, fail };
  };
  const dropFile = (file: File) =>
    fireEvent.drop(window, {
      dataTransfer: { types: ["Files"], files: [file] },
    });

  it("does not replace the questionnaire while a dialog asks about it", async () => {
    const { button, doc } = setup();
    const slow = slowFile("slow.json", "Slow");
    dropFile(slow.file);
    fireEvent.click(button("New"));
    const dialog = await dialogNamed("Start a new questionnaire?");
    await slow.finish();
    expect(doc().title).toBe("Check-in");
    expect(dialog.isConnected).toBe(true);
  });

  it("does not replace a questionnaire imported after it", async () => {
    const utils = setup();
    const slow = slowFile("slow.json", "Slow");
    dropFile(slow.file);
    dropFile(jsonFile("fast.json", JSON.stringify({ ...q, title: "Fast" })));
    await settle();
    expect(utils.doc().title).toBe("Fast");
    await slow.finish();
    expect(utils.doc().title).toBe("Fast");

    const later = slowFile("later.json", "Later");
    dropFile(later.file);
    await paste(utils, JSON.stringify({ ...q, title: "Pasted" }));
    await later.finish();
    expect(utils.doc().title).toBe("Pasted");

    // Also when that import is undone again.
    const undone = slowFile("undone.json", "Undone");
    dropFile(undone.file);
    await paste(utils, JSON.stringify({ ...q, title: "Pasted again" }));
    act(() => utils.store.undo());
    await undone.finish();
    expect(utils.doc().title).toBe("Pasted");
    expect(utils.store.getState().canRedo).toBe(true);

    const failing = slowFile("failing.json", "Failing");
    dropFile(failing.file);
    dropFile(jsonFile("next.json", JSON.stringify({ ...q, title: "Next" })));
    await settle();
    await failing.fail();
    // A later read that fails shows its notice, and none came before it.
    const broken = slowFile("broken.json", "Broken");
    dropFile(broken.file);
    await broken.fail();
    await expect.poll(utils.notices).toContain("Could not read broken.json");
    expect(utils.notices()).not.toContain("failing.json");
  });

  it("is replaced by a paste, also one that is cancelled", async () => {
    const utils = setup();
    const slow = slowFile("slow.json", "Slow");
    dropFile(slow.file);
    fireEvent.click(utils.button("Paste"));
    const dialog = await dialogNamed("Paste Questionnaire JSON");
    fireEvent.click(buttonIn(dialog, "Cancel"));
    await slow.finish();
    expect(utils.doc().title).toBe("Check-in");
  });

  it("does not replace a questionnaire started or loaded after it", async () => {
    const { button, doc, store } = setup();
    const slow = slowFile("slow.json", "Slow");
    dropFile(slow.file);
    fireEvent.click(button("New"));
    fireEvent.click(
      buttonIn(
        await dialogNamed("Start a new questionnaire?"),
        "New questionnaire",
      ),
    );
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    await slow.finish();
    expect(doc().title).toBe("Untitled questionnaire");

    // Another button of the toolbar, such as the app's Example, loads one as well.
    const later = slowFile("later.json", "Later");
    dropFile(later.file);
    act(() => store.load({ ...q, title: "Example" }));
    await later.finish();
    expect(doc().title).toBe("Example");
  });
});

describe("dialog focus", () => {
  it("gives the focus back to the button that opened a dialog", async () => {
    const { button } = setup({ ...q, name: "e1" });
    for (const [opener, title] of [
      ["Paste", "Paste Questionnaire JSON"],
      ["New", "Start a new questionnaire?"],
      ["Download", "Download anyway?"],
    ] as const) {
      const trigger = button(opener);
      trigger.focus();
      fireEvent.click(trigger);
      const dialog = await dialogNamed(title);
      expect(dialog.contains(document.activeElement)).toBe(true);
      fireEvent.click(buttonIn(dialog, "Cancel"));
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  });
});
