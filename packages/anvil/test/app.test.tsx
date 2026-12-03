//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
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
import { App } from "../src/App";
import { persistStore, readStoredQuestionnaire } from "../src/storage";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.useRealTimers();
});

const stored: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Stored questionnaire",
};

describe("browser storage", () => {
  it("reads back a saved questionnaire", () => {
    window.localStorage.setItem("key", JSON.stringify(stored));
    expect(readStoredQuestionnaire("key")).toBe(JSON.stringify(stored));
  });

  it("ignores missing and unreadable entries", () => {
    expect(readStoredQuestionnaire("missing")).toBeUndefined();
    window.localStorage.setItem("broken", "{");
    expect(readStoredQuestionnaire("broken")).toBeUndefined();
  });

  it("saves the questionnaire shortly after each change and stops when asked", () => {
    vi.useFakeTimers();
    const store = createEditorStore(stored);
    const stop = persistStore(store, "key", 100);
    store.updateRoot((draft) => {
      draft.title = "Changed";
    });
    expect(window.localStorage.getItem("key")).toBeNull();
    vi.advanceTimersByTime(100);
    expect(readStoredQuestionnaire("key")).toContain('"title": "Changed"');
    stop();
    store.updateRoot((draft) => {
      draft.title = "Not saved";
    });
    vi.advanceTimersByTime(100);
    expect(readStoredQuestionnaire("key")).toContain('"title": "Changed"');
  });
  it("keeps in-progress empty coding arrays in object-backed autosaves", () => {
    vi.useFakeTimers();
    const store = createEditorStore(stored);
    const stop = persistStore(store, "key", 100);
    store.updateRoot((draft) => {
      draft.extension = [
        {
          url: "https://example.org/code",
          valueCodeableConcept: { coding: [] },
        },
      ];
    });
    vi.advanceTimersByTime(100);
    const saved = readStoredQuestionnaire("key");
    expect(saved).toBeDefined();
    expect(createEditorStore(saved ?? "").questionnaire().extension).toEqual([
      { url: "https://example.org/code", valueCodeableConcept: { coding: [] } },
    ]);
    stop();
  });
});

// jsdom cannot open a <dialog> (no showModal), so its buttons count as hidden.
describe("the app", () => {
  it("opens the questionnaire saved in the browser", () => {
    window.localStorage.setItem("anvil:document", JSON.stringify(stored));
    render(<App />);
    expect(screen.getAllByText("Stored questionnaire").length).toBeGreaterThan(
      0,
    );
  });

  it("imports pasted JSON", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Paste" }));
    fireEvent.change(screen.getByLabelText("Questionnaire JSON"), {
      target: {
        value: JSON.stringify({ ...stored, title: "Pasted questionnaire" }),
      },
    });
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Import", hidden: true }),
      );
    });
    expect(screen.getAllByText("Pasted questionnaire").length).toBeGreaterThan(
      0,
    );
  });

  it("keeps single-resource paste, clipboard export, and persistence exact", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal(
      "navigator",
      Object.assign(Object.create(window.navigator) as Navigator, {
        clipboard: { writeText },
      }),
    );
    try {
      const original =
        ' {"resourceType":"Questionnaire","status":"draft","title":"\\u0041","unknown":1.00000000000000001}\r\n';
      render(<App />);
      fireEvent.click(screen.getByRole("button", { name: "Paste" }));
      fireEvent.paste(screen.getByLabelText("Questionnaire JSON"), {
        clipboardData: {
          getData: (format: string) =>
            format === "text/plain" ? original : "",
        },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Import", hidden: true }),
      );
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy JSON" }));
        vi.advanceTimersByTime(400);
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith(original);
      expect(readStoredQuestionnaire("anvil:document")).toBe(original);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps CRLF when a pasted questionnaire is edited before import", () => {
    vi.useFakeTimers();
    const original =
      '{\r\n"resourceType":"Questionnaire",\r\n"status":"draft","title":"Pasted","unknown":1.00000000000000001\r\n}\r\n';
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Paste" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    fireEvent.paste(input, { clipboardData: { getData: () => original } });
    fireEvent.change(input, {
      target: { value: input.value.replace("Pasted", "Edited") },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Import", hidden: true }),
    );
    void act(() => vi.advanceTimersByTime(400));
    expect(readStoredQuestionnaire("anvil:document")).toBe(
      original.replace("Pasted", "Edited"),
    );
  });

  it("authors a precise decimal through the standalone full JSON panel and saves it", () => {
    vi.useFakeTimers();
    const original =
      '{"resourceType":"Questionnaire","status":"draft","unknown":1.00000000000000001}';
    const edited = original.replace("00001", "00002");
    window.localStorage.setItem("anvil:document", original);
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    expect(input.value).toBe(original);
    fireEvent.change(input, { target: { value: edited } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    void act(() => vi.advanceTimersByTime(400));
    expect(readStoredQuestionnaire("anvil:document")).toBe(edited);
  });

  it("uses the original file text for a single-resource download", async () => {
    vi.useFakeTimers();
    const original =
      ' {"resourceType":"Questionnaire","status":"draft","title":"\\u0041","unknown":1.00000000000000001}\n';
    const file = new File([original], "exact.json");
    Object.defineProperty(file, "text", {
      value: () => Promise.resolve(original),
    });
    const save = vi
      .fn<(blob: Blob) => string>()
      .mockReturnValue("blob:download");
    const revoke = vi.fn();
    const BaseUrl = URL;
    vi.stubGlobal(
      "URL",
      class extends BaseUrl {
        static override readonly createObjectURL = save;
        static override readonly revokeObjectURL = revoke;
      },
    );
    const link = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockReturnValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      const { container } = render(<App />);
      const input = container.querySelector('input[type="file"]');
      if (!input) throw new Error("Expected the file picker");
      await act(async () => {
        fireEvent.change(input, { target: { files: [file] } });
        await Promise.resolve();
      });
      fireEvent.click(screen.getByRole("button", { name: "Download" }));
      expect(link).toHaveBeenCalledOnce();
      const blob = save.mock.calls[0]?.[0];
      if (!blob) throw new Error("Expected a download blob");
      expect(await blob.text()).toBe(original);
      await act(async () => {
        vi.advanceTimersByTime(1000);
        await Promise.resolve();
      });
      expect(revoke).toHaveBeenCalledWith("blob:download");
    } finally {
      confirm.mockRestore();
      link.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("keeps precise quantities and escaped subjects through the visual controls", async () => {
    vi.useFakeTimers();
    const source =
      '{"resourceType":"Questionnaire","status":"draft","subjectType":["\\u0050atient"],"item":[{"linkId":"weight","text":"Weight","type":"quantity","initial":[{"valueQuantity":{"value":1.00000000000000001,"unit":"kg","code":"\\u006bg"}}]}]}';
    window.localStorage.setItem("anvil:document", source);
    const { container } = render(<App />);
    const subjects = screen.getByLabelText("Subject types");
    fireEvent.change(subjects, { target: { value: "Patient, O" } });
    fireEvent.change(subjects, { target: { value: "Patient, Organization" } });
    fireEvent.click(screen.getByRole("treeitem", { name: /Weight/ }));
    const initial = container.querySelector<HTMLElement>(
      '[data-flash-path$="/initial[0]"]',
    );
    if (!initial) throw new Error("Expected the initial value editor");
    fireEvent.change(within(initial).getByLabelText("Unit"), {
      target: { value: "kilograms" },
    });
    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });
    expect(readStoredQuestionnaire("anvil:document")).toBe(
      source
        .replace('["\\u0050atient"]', '["\\u0050atient","Organization"]')
        .replace('"unit":"kg"', '"unit":"kilograms"'),
    );
  });

  it("lets the author choose a questionnaire from a Bundle", () => {
    vi.useFakeTimers();
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Paste" }));
    const first =
      '{"resourceType":"Questionnaire","status":"draft","title":"First","unknown":1.00000000000000001}';
    const second =
      '{"resourceType":"Questionnaire","status":"draft","title":"Second","unknown":1.00000000000000002}';
    const bundle = `{"resourceType":"Bundle","type":"collection","entry":[{"resource":${first}},{"resource":${second}}]}`;
    fireEvent.change(screen.getByLabelText("Questionnaire JSON"), {
      target: { value: bundle },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Import", hidden: true }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Second/, hidden: true }),
    );
    expect(screen.getAllByText("Second").length).toBeGreaterThan(0);
    void act(() => vi.advanceTimersByTime(400));
    expect(readStoredQuestionnaire("anvil:document")).toBe(second);
  });
});
