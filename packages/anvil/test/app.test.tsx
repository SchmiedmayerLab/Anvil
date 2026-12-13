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
} from "@testing-library/react";
import { App } from "../src/App";
import { persistStore, readStoredQuestionnaire } from "../src/storage";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
    expect(readStoredQuestionnaire("key")).toEqual(stored);
  });

  it("ignores missing and unreadable entries", () => {
    expect(readStoredQuestionnaire("missing")).toBeUndefined();
    window.localStorage.setItem("broken", "{");
    expect(readStoredQuestionnaire("broken")).toBeUndefined();
  });

  it("treats blocked storage as empty", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readStoredQuestionnaire("key")).toBeUndefined();
  });

  it("saves the questionnaire shortly after each change and stops when asked", () => {
    vi.useFakeTimers();
    const store = createEditorStore(stored);
    const stop = persistStore(store, "key", 100);
    // Changing the language changes the state but not the document, so nothing is saved.
    store.setLanguage("de");
    vi.advanceTimersByTime(100);
    expect(window.localStorage.getItem("key")).toBeNull();
    store.updateRoot((draft) => {
      draft.title = "Changed";
    });
    expect(window.localStorage.getItem("key")).toBeNull();
    vi.advanceTimersByTime(100);
    expect(readStoredQuestionnaire("key")?.title).toBe("Changed");
    stop();
    store.updateRoot((draft) => {
      draft.title = "Not saved";
    });
    vi.advanceTimersByTime(100);
    expect(readStoredQuestionnaire("key")?.title).toBe("Changed");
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

  it("opens the bundled example when nothing is saved", () => {
    render(<App />);
    expect(screen.getAllByText("Wellbeing check-in").length).toBeGreaterThan(0);
  });

  it("saves changes in the browser shortly after they happen", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(<App />);
    fireEvent.change(screen.getByLabelText("Title"), {
      target: { value: "Renamed" },
    });
    expect(window.localStorage.getItem("anvil:document")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(readStoredQuestionnaire("anvil:document")?.title).toBe("Renamed");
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

  it("lets the author choose a questionnaire from a Bundle", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Paste" }));
    const bundle = {
      resourceType: "Bundle",
      type: "collection",
      entry: [
        { resource: { ...stored, title: "First" } },
        { resource: { ...stored, title: "Second" } },
      ],
    };
    fireEvent.change(screen.getByLabelText("Questionnaire JSON"), {
      target: { value: JSON.stringify(bundle) },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Import", hidden: true }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Second/, hidden: true }),
    );
    expect(screen.getAllByText("Second").length).toBeGreaterThan(0);
  });
});
