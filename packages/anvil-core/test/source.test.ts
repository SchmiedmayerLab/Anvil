//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  moveOptionsToValueSet,
  duplicateItem,
  indentItem,
  insertItem,
  removeItem,
  shiftItem,
} from "../src";
import { at } from "./helpers";

const resource = '{"resourceType":"Questionnaire","status":"draft"';
const first = "1.00000000000000001";
const second = "1.00000000000000002";

describe("source ownership in the editor store", () => {
  it("gives a moved ValueSet concept and selected initial Coding independent exact display metadata", () => {
    const display =
      '{"extension":[{"url":"https://example.org/decimal","valueDecimal":1.00000000000000001}]}';
    const store = createEditorStore(
      `{"resourceType":"Questionnaire","status":"draft","item":[{"linkId":"q","type":"choice","answerOption":[{"initialSelected":true,"valueCoding":{"system":"https://example.org/codes","code":"a","display":"A","_display":${display}}}]}]}`,
    );
    const item = store.getState().document.items[0];
    if (!item) throw new Error("Expected a choice item");
    store.update((draft) => {
      moveOptionsToValueSet(draft, item.uid);
    });
    expect(store.text().split(`"_display":${display}`)).toHaveLength(3);
    store.updateItem(item.uid, (draft) => {
      const coding = draft.initial?.[0]?.valueCoding;
      if (coding) delete coding._display;
    });
    expect(store.text().split(`"_display":${display}`)).toHaveLength(2);
    expect(
      store.questionnaire().item?.[0]?.initial?.[0]?.valueCoding?._display,
    ).toBeUndefined();
  });

  it("moves exact source tokens with an indented item", () => {
    const child = `{"linkId":"a","type":"decimal","text":"\\u0041","initial":[{"valueDecimal":${first}}]}`;
    const group = '{"linkId":"g","type":"group"}';
    const original = `  ${resource},"item":[${group},${child}]}\r\n`;
    const store = createEditorStore(original);
    const uid = at(store.getState().document.items, 1).uid;
    store.update((doc) => {
      indentItem(doc, uid);
    });
    const edited = `  ${resource},"item":[${group.slice(0, -1)},"item":[${child}]}]}\r\n`;
    expect(store.text()).toBe(edited);
    store.undo();
    expect(store.text()).toBe(original);
    store.redo();
    expect(store.text()).toBe(edited);
  });

  it("keeps decimals with the edited siblings that own them", () => {
    const item = (text: string, decimal: string) =>
      `{"linkId":"same","type":"decimal","text":"${text}","initial":[{"valueDecimal":${decimal}}]}`;
    const original = `${resource},"item":[${item("X", first)},${item("X", second)}]}`;
    const store = createEditorStore(original);
    const [a, b] = store.getState().document.items;
    if (!a || !b) throw new Error("Expected two items");
    store.update((doc) => {
      at(doc.items, 0).data.text = "A";
      at(doc.items, 1).data.text = "B";
      shiftItem(doc, b.uid, -1);
    });
    expect(store.text()).toBe(
      `${resource},"item":[${item("B", second)},${item("A", first)}]}`,
    );
  });

  it("removes the selected nested entry even when both decode to the same value", () => {
    const extension = (decimal: string) =>
      `{"url":"decimal","valueDecimal":${decimal}}`;
    const original = `${resource},"extension":[{"url":"outer","extension":[${extension(first)},${extension(second)}]}]}`;
    const store = createEditorStore(original);
    store.updateRoot((doc) => {
      doc.extension?.[0]?.extension?.splice(0, 1);
    });
    const retained = `${resource},"extension":[{"url":"outer","extension":[${extension(second)}]}]}`;
    expect(store.text()).toBe(retained);
    store.undo();
    expect(store.text()).toBe(original);
    store.redo();
    expect(store.text()).toBe(retained);
  });

  it("authors a fresh token after deletion and reinsertion", () => {
    const original = `${resource},"extension":[{"url":"decimal","valueDecimal":${first}}]}`;
    const store = createEditorStore(original);
    store.updateRoot((doc) => {
      const entry = at(doc.extension ?? [], 0);
      delete entry.valueDecimal;
    });
    store.updateRoot((doc) => {
      at(doc.extension ?? [], 0).valueDecimal = 1;
    });
    expect(store.text()).toBe(
      `${resource},"extension":[{"url":"decimal","valueDecimal":1}]}`,
    );
    store.undo(2);
    expect(store.text()).toBe(original);
    store.redo(2);
    expect(store.text()).toBe(
      `${resource},"extension":[{"url":"decimal","valueDecimal":1}]}`,
    );
  });

  it("records same-number assignments, including deletion and reinsertion within one update", () => {
    const original = `${resource},"extension":[{"url":"a","valueDecimal":${first}},{"url":"b","valueDecimal":${second}}]}`;
    const store = createEditorStore(original);
    store.updateRoot((doc) => {
      at(doc.extension ?? [], 0).valueDecimal = 1;
      const entry = at(doc.extension ?? [], 1);
      delete entry.valueDecimal;
      entry.valueDecimal = 1;
    });
    expect(store.getState().revision).toBe(1);
    expect(store.text()).toBe(
      `${resource},"extension":[{"url":"a","valueDecimal":1},{"url":"b","valueDecimal":1}]}`,
    );
    store.undo();
    expect(store.text()).toBe(original);
  });

  it("undoes and redoes a revision that changes only a raw token", () => {
    const original = `${resource},"extension":[{"url":"a","valueDecimal":${first}}]}`;
    const store = createEditorStore(original);
    const before = store.getState();
    store.updateRoot((doc) => {
      at(doc.extension ?? [], 0).valueDecimal = 1;
    });
    const edited = `${resource},"extension":[{"url":"a","valueDecimal":1}]}`;
    expect(store.getState().document).toBe(before.document);
    expect(store.getState().revision).toBe(1);
    expect(store.text()).toBe(edited);
    store.undo();
    expect(store.getState().revision).toBe(0);
    expect(store.text()).toBe(original);
    store.redo();
    expect(store.getState().revision).toBe(1);
    expect(store.text()).toBe(edited);
  });

  it("deletes empty members and preserves unknown FHIR data and untouched empty item lists", () => {
    const unknown =
      '"_title":{"extension":[{"url":"x","valueString":"\\u0042"}]},"other":{"__proto__":{"n":1e400},"empty":[],"decimal":-0.00}';
    const original = `${resource},"remove":"","item":[{"linkId":"i","type":"group","item":[]}],${unknown}}`;
    const store = createEditorStore(original);
    store.updateRoot((doc) => {
      delete doc.remove;
      doc.title = "New";
    });
    expect(store.text()).toBe(
      `${resource},"item":[{"linkId":"i","type":"group","item":[]}],${unknown},"title":"New"}`,
    );
  });

  it("preserves explicitly retained nested objects in a replacement array", () => {
    const list = `[{"url":"x","valueDecimal":${first}},{"url":"x","valueDecimal":${second}}]`;
    const store = createEditorStore(`${resource},"extension":${list}}`);
    store.updateRoot((doc) => {
      const kept = doc.extension?.filter((_, index) => index === 1);
      if (kept) doc.extension = kept;
    });
    expect(store.text()).toBe(
      `${resource},"extension":[{"url":"x","valueDecimal":${second}}]}`,
    );
    store.updateRoot((doc) => {
      at(doc.extension ?? [], 0).id = "survivor";
    });
    expect(store.text()).toContain(`"valueDecimal":${second},"id":"survivor"`);
  });

  it("rejects structural edits of primitive arrays with noncanonical tokens atomically", () => {
    const original = `${resource},"unknown":[${first},${second}]}`;
    const store = createEditorStore(original);
    expect(() =>
      store.updateRoot((doc) => {
        doc.title = "Uncommitted";
        (doc.unknown as number[]).reverse();
      }),
    ).toThrow("exact primitive tokens");
    expect(() =>
      store.updateRoot((doc) => {
        doc.unknown = [...(doc.unknown as number[])].reverse();
      }),
    ).toThrow("exact primitive tokens");
    expect(store.text()).toBe(original);
    expect(store.getState().revision).toBe(0);
  });

  it("copies exact source data when duplicating an item and rewires its conditions", () => {
    const item = `{"linkId":"i","type":"decimal","text":"\\u0041","enableWhen":[{"question":"i","operator":"=","answerDecimal":${first}}],"item":[]}`;
    const source = `${resource},"item":[${item}]}`;
    const copy = item
      .replace('"linkId":"i"', '"linkId":"i-copy"')
      .replace('"question":"i"', '"question":"i-copy"');
    const store = createEditorStore(source);
    const uid = at(store.getState().document.items, 0).uid;
    store.update((doc) => {
      duplicateItem(doc, uid);
    });
    expect(store.text()).toBe(`${resource},"item":[${item},${copy}]}`);
    store.updateRoot((doc) => {
      doc.title = "Edited";
    });
    expect(store.text()).toContain(copy);
  });

  it("gives a fresh nested object its authored value instead of borrowing a token", () => {
    const original = `${resource},"extension":[{"url":"x","valueDecimal":${first}}]}`;
    const store = createEditorStore(original);
    store.updateRoot((doc) => {
      const list = doc.extension ?? [];
      list.splice(0, 1, { url: "x", valueDecimal: 1 });
    });
    expect(store.text()).toBe(
      `${resource},"extension":[{"url":"x","valueDecimal":1}]}`,
    );
  });

  it("rejects aliased and non-JSON containers without changing the active revision", () => {
    const original = `${resource},"other":{"valueDecimal":${first}}}`;
    const store = createEditorStore(original);
    const old = store.getState();
    expect(() =>
      store.updateRoot((doc) => {
        doc.alias = old.document.root.other;
      }),
    ).toThrow("distinct containers");
    expect(() =>
      store.updateRoot((doc) => {
        doc.other = new Date(0);
      }),
    ).toThrow("plain JSON objects");
    expect(store.getState()).toBe(old);
    expect(store.text()).toBe(original);
  });

  it("guards an exact array moved into a newly authored container in the same edit", () => {
    const original = `${resource},"left":{"v":[${first},${second}]}}`;
    const store = createEditorStore(original);
    const before = store.getState();
    expect(() =>
      store.updateRoot((draft) => {
        const left = draft.left as { v: number[] };
        draft.right = { copy: left.v };
        delete draft.left;
        (draft.right as { copy: number[] }).copy.reverse();
      }),
    ).toThrow("exact primitive tokens");
    expect(store.getState()).toBe(before);
    expect(store.text()).toBe(original);
  });

  it("rejects the whole revision even when a recipe catches the array error", () => {
    const original = `${resource},"unknown":[${first},${second},2,3]}`;
    const store = createEditorStore(original);
    expect(() =>
      store.updateRoot((draft) => {
        try {
          (draft.unknown as number[]).reverse();
        } catch {
          draft.title = "Should roll back";
        }
      }),
    ).toThrow("exact primitive tokens");
    expect(store.text()).toBe(original);
    expect(store.getState().revision).toBe(0);
  });

  it("tracks same-number scalar writes through a newly authored container", () => {
    const store = createEditorStore(
      `${resource},"left":{"v":{"n":${first},"text":"\\u0041"}}}`,
    );
    store.updateRoot((draft) => {
      const left = draft.left as { v: { n: number; text: string } };
      draft.right = { copy: left.v };
      delete draft.left;
      (draft.right as { copy: { n: number } }).copy.n = 1;
    });
    expect(store.text()).toBe(
      `${resource},"right":{"copy":{"n":1,"text":"\\u0041"}}}`,
    );
  });

  it("restores exact source when reinserting the same saved item and its descendants", () => {
    const item = `{"linkId":"g","type":"group","text":"\\u0041","item":[{"linkId":"d","type":"decimal","initial":[{"valueDecimal":${first}}],"item":[]}]}`;
    const original = `${resource},"item":[${item}]}`;
    const store = createEditorStore(original);
    const saved = at(store.getState().document.items, 0);
    store.update((doc) => {
      removeItem(doc, saved.uid);
    });
    expect(store.text()).toBe(`${resource}}`);
    store.update((doc) => {
      insertItem(doc, saved, { parentUid: null, index: 0 });
    });
    expect(store.text()).toBe(original);
    store.undo();
    expect(store.text()).toBe(`${resource}}`);
    store.redo();
    expect(store.text()).toBe(original);
  });

  it("restores the detached item's source from the history revision being edited", () => {
    const item = `{"linkId":"d","type":"decimal","initial":[{"valueDecimal":${first}}]}`;
    const original = `${resource},"item":[${item}]}`;
    const store = createEditorStore(original);
    const saved = at(store.getState().document.items, 0);
    const remove = () =>
      store.update((doc) => {
        removeItem(doc, saved.uid);
      });
    const insert = () =>
      store.update((doc) => {
        insertItem(doc, saved, { parentUid: null, index: 0 });
      });
    remove();
    insert();
    store.updateItem(saved.uid, (data) => {
      at(data.initial ?? [], 0).valueDecimal = 1;
    });
    expect(store.itemText(saved.uid)).toBe(item.replace(first, "1"));
    remove();
    store.undo(3);
    store.redo(3);
    store.undo(3);
    insert();
    expect(store.itemText(saved.uid)).toBe(item);
    expect(store.text()).toBe(original);
  });

  it("preserves editable empty members for documents created from JavaScript objects", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      title: "",
    });
    expect(JSON.parse(store.text())).toHaveProperty("title", "");
    expect(store.getState().sourceBacked).toBe(false);
    store.load(`${resource},"title":""}`);
    expect(store.text()).toContain('"title":""');
    store.undo();
    expect(store.getState().sourceBacked).toBe(false);
    store.redo();
    expect(store.getState().sourceBacked).toBe(true);
  });

  it("retains escaped primitive ownership when appending and editing its canonical suffix", () => {
    const original = `${resource},"subjectType":["\\u0050atient"]}`;
    const store = createEditorStore(original);
    store.updateRoot((draft) => {
      draft.subjectType?.push("Organization");
    });
    store.updateRoot((draft) => {
      draft.subjectType?.splice(1, 1, "Practitioner");
    });
    expect(store.text()).toBe(
      `${resource},"subjectType":["\\u0050atient","Practitioner"]}`,
    );
  });

  it("rejects duplicate decoded member names", () => {
    expect(() =>
      createEditorStore(
        `${resource},"unknown":{"a":${first},"\\u0061":${second}}}`,
      ),
    ).toThrow('Repeated JSON member "a"');
  });

  it("keeps raw tabs, CRLF, escaped member names and whitespace on a no-op", () => {
    const original =
      ' \r\n{\r\n\t"resourceType" : "Questionnaire",\r\n\t"status" : "draft",\r\n\t"\\u0078" : [ -0, 1.5000 ]\r\n}\r\n';
    const store = createEditorStore(original);
    store.update(() => undefined);
    expect(store.text()).toBe(original);
    expect(store.getState().revision).toBe(0);
    store.updateRoot((doc) => {
      doc.title = "New";
    });
    expect(store.text()).toBe(
      original.replace("\r\n}", ',\r\n\t"title" : "New"\r\n}'),
    );
  });
});

describe("source edits through property descriptors", () => {
  it("tracks writes to a container read through its property descriptor", () => {
    const original = `${resource},"other":{"valueDecimal":${first},"text":"\\u0041"}}`;
    const store = createEditorStore(original);
    store.updateRoot((draft) => {
      const descriptor = Object.getOwnPropertyDescriptor(draft, "other");
      (descriptor?.value as { text: string }).text = "B";
    });
    expect(store.text()).toBe(original.replace('"\\u0041"', '"B"'));
  });
});

describe("source edits that cannot be written", () => {
  const original = `${resource},"item":[{"linkId":"a","type":"decimal","initial":[{"valueDecimal":${first}}]}]}`;

  const expectUnchanged = (
    store: ReturnType<typeof createEditorStore>,
    edit: () => void,
    message: string,
  ) => {
    const before = store.getState();
    expect(edit).toThrow(message);
    expect(store.getState()).toBe(before);
    expect(store.text()).toBe(original);
  };

  it("rejects values that have no JSON spelling", () => {
    const store = createEditorStore(original);
    expectUnchanged(
      store,
      () =>
        store.updateRoot((draft) => {
          draft.unknown = 1n;
        }),
      "Cannot write a bigint as JSON",
    );
    expectUnchanged(
      store,
      () =>
        store.updateRoot((draft) => {
          Object.defineProperty(draft, "title", { value: "Defined" });
        }),
      "Use assignments to edit JSON members",
    );
  });

  it("writes an undefined array entry as null", () => {
    const store = createEditorStore(original);
    store.updateRoot((draft) => {
      draft.unknown = [1, undefined];
    });
    expect(store.text()).toBe(
      original.replace("]}]}", ']}],"unknown":[1,null]}'),
    );
  });

  it("rejects a container written twice and nested items edited as item data", () => {
    const store = createEditorStore(original);
    const uid = at(store.getState().document.items, 0).uid;
    expectUnchanged(
      store,
      () =>
        store.updateRoot((draft) => {
          const shared = { value: 1 };
          draft.left = shared;
          draft.right = shared;
        }),
      "distinct containers",
    );
    expectUnchanged(
      store,
      () =>
        store.updateItem(uid, (draft) => {
          draft.item = [{ linkId: "child", type: "string" }];
        }),
      "Edit nested questionnaire items through the editor item tree",
    );
  });

  it("rejects the same editor item twice in one list", () => {
    const store = createEditorStore(original);
    expectUnchanged(
      store,
      () =>
        store.update((draft) => {
          draft.items.push(at(draft.items, 0));
        }),
      "Repeated editor item UID",
    );
  });
});
