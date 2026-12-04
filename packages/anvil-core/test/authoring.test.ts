//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  parseJsonForObjectEdit,
  preservesDecimal,
  type Questionnaire,
} from "../src";
import { at } from "./helpers";

describe("authoring through scoped JSON and source drafts", () => {
  it("accepts equivalent decimal notation in scoped JSON and rejects numbers that would change", () => {
    expect(
      parseJsonForObjectEdit(
        '{"values":[1.2500e+2,0.000,{"value":-2.50e-1}],"enabled":false,"text":"draft"}',
      ),
    ).toEqual({
      values: [125, 0, { value: -0.25 }],
      enabled: false,
      text: "draft",
    });
    for (const number of ["1.00000000000000001", "1e309", "1e-400", "-0"]) {
      expect(() =>
        parseJsonForObjectEdit(`{"values":[{"value":${number}}]}`),
      ).toThrow(
        "This number would lose precision. Enter it in the full JSON panel.",
      );
    }
  });

  it("compares a typed number with the decimal JavaScript keeps", () => {
    expect(preservesDecimal("1.2500e+2", 125)).toBe(true);
    expect(preservesDecimal("000", 0)).toBe(true);
    expect(preservesDecimal("1.00000000000000001", 1)).toBe(false);
    expect(preservesDecimal("-0.0", -0)).toBe(false);
    expect(preservesDecimal("1e309", Infinity)).toBe(false);
    for (const text of ["", ".", "-", "e5", "0x10", "1,5"]) {
      expect(preservesDecimal(text, 16)).toBe(false);
    }
  });

  it("uses indentation from a nested array when adding an extension to a source draft", () => {
    const original =
      '{"resourceType":"Questionnaire","status":"draft","extension":[\n\t{"url":"https://example.org/mass","valueDecimal":1.00000000000000001}\n]}';
    const store = createEditorStore(original);
    store.updateRoot((draft) => {
      draft.extension?.push({
        url: "https://example.org/active",
        valueBoolean: false,
      });
    });
    const edited = store.text();
    expect(edited).toContain(
      '\n\t\t{"url":"https://example.org/mass","valueDecimal":1.00000000000000001}',
    );
    expect(edited).toContain(
      '\n\t\t{\n\t\t\t"url":"https://example.org/active",\n\t\t\t"valueBoolean":false\n\t\t}',
    );
    store.undo();
    expect(store.text()).toBe(original);
  });

  it("leaves the source and history intact when a typed edit authors a nonfinite number", () => {
    const original =
      '{"resourceType":"Questionnaire","status":"draft","extension":[{"url":"https://example.org/mass","valueDecimal":1.00000000000000001}]}';
    const store = createEditorStore(original);
    const state = store.getState();
    expect(() =>
      store.updateRoot((draft) => {
        at(draft.extension, 0).valueDecimal = Infinity;
      }),
    ).toThrow("An authored JSON number must be finite");
    expect(store.getState()).toBe(state);
    expect(store.text()).toBe(original);
    expect(store.getHistory().undo).toEqual([]);
  });

  it("exports an object-backed group subtree with its current descendants", () => {
    const questionnaire: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "group",
          type: "group",
          item: [{ linkId: "weight", type: "decimal" }],
        },
      ],
    };
    const store = createEditorStore(questionnaire);
    const group = at(store.getState().document.items, 0);
    const child = at(group.children, 0);
    store.updateItem(child.uid, (draft) => {
      draft.initial = [{ valueDecimal: 12.5 }];
    });
    const result = store.itemText(group.uid);
    if (result === undefined) throw new Error("Expected group JSON");
    expect(JSON.parse(result)).toEqual({
      linkId: "group",
      type: "group",
      item: [
        {
          linkId: "weight",
          type: "decimal",
          initial: [{ valueDecimal: 12.5 }],
        },
      ],
    });
    expect(store.itemText("missing")).toBeUndefined();
  });
});
