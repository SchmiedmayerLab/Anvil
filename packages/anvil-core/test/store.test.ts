//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  findItem,
  type EditorStore,
  toQuestionnaire,
  type Questionnaire,
} from "../src";
import { defined } from "../src/assert";
import sample from "./fixtures/sample.json";
import { at } from "./helpers";

const q = sample as unknown as Questionnaire;

const textOf = (store: EditorStore, uid: string) =>
  defined(findItem(store.getState().document, uid), "the edited item").item.data
    .text;

const changeNothing = (): undefined => undefined;

describe("editor store", () => {
  it("undoes and redoes document changes", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 1).uid;
    store.updateItem(uid, (d) => {
      d.text = "Changed";
    });
    expect(textOf(store, uid)).toBe("Changed");
    expect(store.getState().canUndo).toBe(true);
    store.undo();
    expect(textOf(store, uid)).toBe("How do you feel today?");
    expect(store.getState().canRedo).toBe(true);
    store.redo();
    expect(textOf(store, uid)).toBe("Changed");
  });

  it("coalesces rapid edits with the same key into one undo step", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 1).uid;
    for (const text of ["H", "He", "Hel", "Hell", "Hello"]) {
      store.updateItem(
        uid,
        (d) => {
          d.text = text;
        },
        {
          coalesce: `${uid}:text`,
        },
      );
    }
    store.updateItem(uid, (d) => {
      d.prefix = "1.";
    });
    store.undo();
    expect(textOf(store, uid)).toBe("Hello");
    store.undo();
    expect(textOf(store, uid)).toBe("How do you feel today?");
    expect(store.getState().canUndo).toBe(false);
  });

  it("ignores updates that change nothing", () => {
    const store = createEditorStore(q);
    const before = store.getState().document;
    store.update(changeNothing);
    expect(store.getState().document).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it("clears the selection when the selected item disappears", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 3).uid;
    store.select(uid);
    store.update((doc) => {
      doc.items.splice(3, 1);
    });
    expect(store.getState().selection).toBeNull();
  });

  it("loads a new document undoably and bumps the revision", () => {
    const store = createEditorStore(q);
    store.load({
      resourceType: "Questionnaire",
      status: "draft",
      title: "Other",
    });
    expect(toQuestionnaire(store.getState().document).title).toBe("Other");
    expect(store.getState().revision).toBe(1);
    store.undo();
    expect(toQuestionnaire(store.getState().document).title).toBe(
      "Sample intake",
    );
  });

  it("notifies subscribers", () => {
    const store = createEditorStore(q);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.select(at(store.getState().document.items, 0).uid);
    store.updateRoot((d) => {
      d.title = "x";
    });
    unsubscribe();
    store.updateRoot((d) => {
      d.title = "y";
    });
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
