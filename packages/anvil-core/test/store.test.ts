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
  removeExtension,
  setExtensionValue,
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
  it("keeps exact source bytes and untouched number text through visual edits", () => {
    const original =
      ' { "resourceType": "Questionnaire", "status": "draft", "title": "\\u0041", "item": [{"linkId":"weight","type":"decimal","initial":[{"valueDecimal":1.500}]}] }\r\n';
    const store = createEditorStore(original);
    expect(store.text()).toBe(original);

    const uid = at(store.getState().document.items, 0).uid;
    store.updateItem(uid, (item) => {
      item.text = "Weight";
    });
    const edited = store.text();
    expect(edited).toContain('"valueDecimal":1.500');
    expect(edited).toContain('"title": "\\u0041"');
    expect(JSON.parse(edited)).toEqual(store.questionnaire());
    store.undo();
    expect(store.text()).toBe(original);
    store.redo();
    expect(store.text()).toBe(edited);
  });

  it.each([undefined, [{ url: "b" }], { url: "b" }])(
    "records nothing when a missing extension is removed from %j",
    (extension) => {
      const store = createEditorStore({
        resourceType: "Questionnaire",
        status: "draft",
        item: [
          { linkId: "a", type: "string", ...(extension && { extension }) },
        ],
      } as Questionnaire);
      const before = store.getState();
      const uid = at(before.document.items, 0).uid;
      store.updateItem(uid, (item) => {
        removeExtension(item, "a");
        setExtensionValue(item, "a", "Integer", undefined);
      });
      expect(store.getState().document).toBe(before.document);
      expect(store.getState().canUndo).toBe(before.canUndo);
    },
  );

  it("restores the correct source after undoing and redoing a load", () => {
    const first =
      '{"resourceType":"Questionnaire","status":"draft","title":"First"}';
    const second =
      ' {"resourceType":"Questionnaire","status":"draft","title":"Second"}\n';
    const store = createEditorStore(first);
    store.load(second);
    expect(store.text()).toBe(second);
    store.undo();
    expect(store.text()).toBe(first);
    store.redo();
    expect(store.text()).toBe(second);
    store.load(first, { resetHistory: true });
    expect(store.getState().canUndo).toBe(false);
    expect(store.text()).toBe(first);
  });

  it("keeps the active revision and source when invalid text fails to load", () => {
    const original = '{"resourceType":"Questionnaire","status":"draft"}';
    const store = createEditorStore(original);
    const state = store.getState();
    expect(() =>
      store.load('{"resourceType":"Questionnaire","item":7}'),
    ).toThrow("Questionnaire.item must be an array");
    expect(store.getState()).toBe(state);
    expect(store.text()).toBe(original);
  });

  it("owns loaded content and returns an independent Questionnaire", () => {
    const input: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      extension: [
        { url: "http://example.org/extension", valueString: "Original" },
      ],
    };
    const store = createEditorStore(input);
    at(defined(input.extension, "source extension"), 0).valueString = "Input";
    const exported = store.questionnaire();
    at(defined(exported.extension, "exported extension"), 0).valueString =
      "Output";
    expect(store.questionnaire().extension).toEqual([
      { url: "http://example.org/extension", valueString: "Original" },
    ]);
    expect(store.getState().revision).toBe(0);
  });

  it("freezes the published snapshot, including language and history metadata", () => {
    const store = createEditorStore(q);
    store.addLanguage("en");
    store.updateRoot((draft) => {
      draft.title = "Changed";
    });
    store.undo();
    const snapshot = store.getState();
    const move = defined(snapshot.lastHistoryMove, "undo metadata");
    expect(store.getState()).toBe(snapshot);
    expect(() => Object.assign(snapshot, { revision: 999 })).toThrow(TypeError);
    expect(() => Object.assign(snapshot.addedLanguages, { 0: "de" })).toThrow(
      TypeError,
    );
    expect(() => Object.assign(move, { kind: "redo" })).toThrow(TypeError);
    expect(() => move.steps.pop()).toThrow(TypeError);
    expect(() => Object.assign(at(move.steps, 0), { label: "Other" })).toThrow(
      TypeError,
    );
  });

  it("freezes nested recipe input even under a shallow frozen object", () => {
    const nested = { url: "child", valueString: "Original" };
    const input = Object.freeze({ url: "parent", extension: [nested] });
    const store = createEditorStore(q);
    store.updateRoot((draft) => {
      draft.extension = [input];
    });
    const revision = store.getState().revision;
    expect(() => {
      nested.valueString = "Outside edit";
    }).toThrow(TypeError);
    expect(store.questionnaire().extension).toEqual([
      { url: "parent", extension: [{ url: "child", valueString: "Original" }] },
    ]);
    expect(store.getState().revision).toBe(revision);
  });

  it("rejects a recipe accessor before publishing or changing history", () => {
    let external = "Original";
    const extension = Object.freeze({
      url: "http://example.org/extension",
      get valueString() {
        return external;
      },
    });
    const store = createEditorStore(q);
    const snapshot = store.getState();
    const listener = vi.fn();
    store.subscribe(listener);

    const insert = () =>
      store.updateRoot((draft) => {
        draft.title = "Uncommitted";
        draft.extension = [extension];
      });
    expect(insert).toThrow(/accessor/i);
    external = "Outside edit";
    expect(insert).toThrow(/accessor/i);
    expect(store.getState()).toBe(snapshot);
    expect(store.getHistory().undo).toEqual([]);
    expect(listener).not.toHaveBeenCalled();

    store.updateRoot((draft) => {
      draft.title = "Committed";
    });
    expect(store.getState().revision).toBe(snapshot.revision + 1);
    expect(store.getState().document.items).toBe(snapshot.document.items);
  });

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

  it("returns to the earlier revision on undo and to the later one on redo", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 1).uid;
    const initial = store.getState().revision;
    store.updateItem(uid, (draft) => {
      draft.text = "First";
    });
    const first = store.getState().revision;
    store.updateItem(uid, (draft) => {
      draft.text = "Second";
    });
    const second = store.getState().revision;
    expect(new Set([initial, first, second]).size).toBe(3);
    store.undo();
    expect(store.getState().revision).toBe(first);
    store.undo();
    expect(store.getState().revision).toBe(initial);
    store.redo(2);
    expect(store.getState().revision).toBe(second);
    store.undo();
    store.updateItem(uid, (draft) => {
      draft.text = "Third";
    });
    expect([initial, first, second]).not.toContain(store.getState().revision);
  });

  it("changes the history version with every change of the history and never returns to one", () => {
    const store = createEditorStore(q);
    const seen = [store.getState().history];
    const next = () => {
      const version = store.getState().history;
      expect(seen).not.toContain(version);
      seen.push(version);
    };
    store.updateRoot((d) => {
      d.title = "Other";
    });
    next();
    store.undo();
    next();
    store.redo();
    next();
    store.load({ resourceType: "Questionnaire", status: "draft" });
    next();
    store.undo();
    next();
    store.load(q, { resetHistory: true });
    next();
  });

  it("undoes and redoes only for the history version given", () => {
    const store = createEditorStore(q);
    store.updateRoot((d) => {
      d.title = "One";
    });
    const shown = store.getState().history;
    // The history changes and returns to the same revision with another step to redo.
    store.load({ resourceType: "Questionnaire", status: "draft" });
    store.undo();
    const text = store.text();
    store.redo(1, { history: shown });
    expect(store.text()).toBe(text);
    store.undo(1, { history: shown });
    expect(store.text()).toBe(text);
    store.undo(1, { history: store.getState().history });
    expect(toQuestionnaire(store.getState().document).title).not.toBe("One");
  });

  it("starts a session on load and returns to the earlier one on undo", () => {
    const store = createEditorStore(q);
    expect(store.getState().session).toBe(0);
    store.load({ resourceType: "Questionnaire", status: "draft" });
    expect(store.getState().session).toBe(1);
    store.undo();
    expect(store.getState().session).toBe(0);
    store.redo();
    expect(store.getState().session).toBe(1);
  });

  it("loads without history when asked to reset it", () => {
    const store = createEditorStore(q);
    store.updateRoot((draft) => {
      draft.title = "Changed";
    });
    store.load(
      { resourceType: "Questionnaire", status: "draft" },
      { resetHistory: true },
    );
    expect(store.getState().canUndo).toBe(false);
    expect(store.getHistory().undo).toEqual([]);
    expect(store.questionnaire()).toEqual({
      resourceType: "Questionnaire",
      status: "draft",
    });
  });

  it("selects an item by its index path", () => {
    const store = createEditorStore(q);
    const nested = at(at(store.getState().document.items, 0).children, 0);
    expect(store.selectPath([0, 0])).toBe(true);
    expect(store.getState().selection).toBe(nested.uid);
    expect(store.selectPath([99])).toBe(false);
    expect(store.getState().selection).toBe(nested.uid);
  });

  it("keeps the edited language and added languages until the next load", () => {
    const store = createEditorStore(q);
    store.setLanguage("de");
    store.addLanguage("fr");
    store.addLanguage("FR");
    expect(store.getState().language).toBe("de");
    expect(store.getState().addedLanguages).toEqual(["fr"]);
    store.load({ resourceType: "Questionnaire", status: "draft" });
    expect(store.getState().language).toBeNull();
    expect(store.getState().addedLanguages).toEqual([]);
  });

  it("notifies subscribers once per load", () => {
    const store = createEditorStore(q);
    const listener = vi.fn();
    store.subscribe(listener);
    store.load({ resourceType: "Questionnaire", status: "draft" });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
