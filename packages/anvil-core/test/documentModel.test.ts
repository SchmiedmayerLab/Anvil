//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { produce } from "immer";
import {
  convertStringOptionsToCodes,
  createEditorStore,
  createEmptyDocument,
  describeChange,
  duplicateItem,
  diffDocuments,
  findItem,
  focusOfChange,
  fromQuestionnaire,
  indentItem,
  isDescendant,
  itemName,
  moveOptionsToValueSet,
  newUid,
  parseQuestionnaireJson,
  serializeQuestionnaire,
  shiftItem,
  suggestFileName,
  toQuestionnaire,
  uniqueContainedId,
  walkItems,
  whyCannotIndent,
  whyCannotOutdent,
  type EditorDocument,
  type EditorItem,
  type Questionnaire,
} from "../src";
import { defined } from "../src/assert";
import { at } from "./helpers";

const questionnaire = (extra: Record<string, unknown> = {}): Questionnaire => ({
  resourceType: "Questionnaire",
  status: "draft",
  ...extra,
});

const docOf = (...item: unknown[]): EditorDocument =>
  fromQuestionnaire(questionnaire({ item }));

const uidOf = (doc: EditorDocument, linkId: string): string => {
  const find = (items: EditorItem[]): EditorItem | undefined =>
    items.reduce<EditorItem | undefined>(
      (found, i) => found ?? (i.data.linkId === linkId ? i : find(i.children)),
      undefined,
    );
  return defined(find(doc.items), `item ${linkId}`).uid;
};

const itemData = (doc: EditorDocument, linkId: string) =>
  defined(findItem(doc, uidOf(doc, linkId)), `item ${linkId}`).item.data;

describe("importing JSON", () => {
  const parse = (value: unknown) =>
    parseQuestionnaireJson(JSON.stringify(value));

  it("rejects empty input and malformed subject types", () => {
    expect(parseQuestionnaireJson("   ")).toEqual({
      ok: false,
      error: "The input is empty.",
    });
    expect(parse(questionnaire({ subjectType: "Patient" }))).toEqual({
      ok: false,
      error:
        "The editor cannot open this file: Questionnaire.subjectType must be an array",
    });
    expect(parse(questionnaire({ subjectType: ["Patient"] })).ok).toBe(true);
  });

  it("reads the Questionnaires of a Bundle and skips other entries", () => {
    const result = parse({
      resourceType: "Bundle",
      entry: [
        "not an entry",
        { resource: { resourceType: "Patient" } },
        { resource: questionnaire({ id: "first" }) },
      ],
    });
    expect(result).toEqual({
      ok: true,
      questionnaires: [questionnaire({ id: "first" })],
      texts: [JSON.stringify(questionnaire({ id: "first" }))],
      source: "Bundle",
    });
  });

  it("rejects Bundles without usable Questionnaires", () => {
    const empty = {
      ok: false,
      error: "The Bundle does not contain any Questionnaire resources.",
    };
    expect(parse({ resourceType: "Bundle" })).toEqual(empty);
    expect(parse({ resourceType: "Bundle", entry: [] })).toEqual(empty);
    expect(
      parse({
        resourceType: "Bundle",
        entry: [{ resource: questionnaire({ item: {} }) }],
      }),
    ).toEqual({
      ok: false,
      error:
        "The editor cannot open this file: Bundle.entry[0].resource.item must be an array",
    });
  });
});

describe("exporting JSON", () => {
  it("keeps empty values unless pruning is requested", () => {
    const q = questionnaire({ title: "", code: [] });
    expect(JSON.parse(serializeQuestionnaire(q))).toEqual(q);
    expect(JSON.parse(serializeQuestionnaire(q, { prune: true }))).toEqual(
      questionnaire(),
    );
  });

  it("orders nested extensions, entries and value sets and keeps other values", () => {
    const q = questionnaire({
      item: [
        {
          type: "group",
          linkId: "g",
          modifierExtension: [
            { valueString: "m", url: "http://example.org/m" },
          ],
          extension: [
            {
              extension: [
                { valueString: "inner", url: "http://example.org/i" },
              ],
              url: "http://example.org/outer",
            },
            "not an extension",
          ],
          enableWhen: [
            "not a condition",
            { answerBoolean: true, question: "x", operator: "=" },
          ],
          initial: [{ valuex: 1, valueString: "s" }],
          item: ["not an item", { type: "string", linkId: "s" }],
        },
      ],
      contained: [
        "not a resource",
        { id: "lib", resourceType: "Library" },
        {
          compose: {
            include: [
              "not an include",
              {
                concept: ["not a concept", { display: "A", code: "a" }],
                system: "s",
              },
            ],
          },
          id: "vs",
          resourceType: "ValueSet",
        },
      ],
    });
    const out = JSON.parse(
      serializeQuestionnaire(
        { ...q, item: [...(q.item ?? []), "not an item" as never] },
        { prune: false },
      ),
    ) as Record<string, unknown>;
    expect(at(out.item as unknown[], 1)).toBe("not an item");
    const group = at(out.item as Array<Record<string, unknown>>, 0);
    expect(Object.keys(group)).toEqual([
      "extension",
      "modifierExtension",
      "linkId",
      "type",
      "enableWhen",
      "initial",
      "item",
    ]);
    expect(group.modifierExtension).toEqual([
      { url: "http://example.org/m", valueString: "m" },
    ]);
    const outer = at(group.extension as Array<Record<string, unknown>>, 0);
    expect(Object.keys(outer)).toEqual(["url", "extension"]);
    expect(outer.extension).toEqual([
      { url: "http://example.org/i", valueString: "inner" },
    ]);
    expect(at(group.extension as unknown[], 1)).toBe("not an extension");
    expect(group.enableWhen).toEqual([
      "not a condition",
      { question: "x", operator: "=", answerBoolean: true },
    ]);
    expect(Object.keys(at(group.initial as object[], 0))).toEqual([
      "valueString",
      "valuex",
    ]);
    expect(at(group.item as unknown[], 0)).toBe("not an item");
    const contained = out.contained as unknown[];
    expect(at(contained, 0)).toBe("not a resource");
    expect(Object.keys(at(contained, 1) as object)).toEqual([
      "id",
      "resourceType",
    ]);
    expect(at(contained, 2)).toEqual({
      resourceType: "ValueSet",
      id: "vs",
      compose: {
        include: [
          "not an include",
          {
            system: "s",
            concept: ["not a concept", { code: "a", display: "A" }],
          },
        ],
      },
    });
    expect(serializeQuestionnaire(questionnaire(), { indent: 0 })).toBe(
      '{"resourceType":"Questionnaire","status":"draft"}\n',
    );
  });

  it("falls back to a generic file name", () => {
    expect(suggestFileName(questionnaire({ name: "!!!" }))).toBe(
      "questionnaire.json",
    );
    expect(suggestFileName(questionnaire({ title: "Sleep Check" }))).toBe(
      "sleep-check.json",
    );
  });
});

describe("converting text options to codes", () => {
  it("rewrites initial values and conditions that use the texts", () => {
    const doc = docOf(
      {
        linkId: "mood",
        type: "choice",
        answerOption: [
          { valueString: "Good" },
          { valueString: "  " },
          { valueString: "Good" },
        ],
        initial: [
          "not an initial",
          { valueInteger: 1 },
          { valueString: "Good", _valueString: { extension: [] } },
          { valueString: "Good" },
          { valueString: "Other" },
        ],
      },
      {
        linkId: "follow-up",
        type: "string",
        enableWhen: [
          "not a condition",
          { question: "other", operator: "=", answerString: "Good" },
          { question: "mood", operator: "=", answerBoolean: true },
          { question: "mood", operator: "=", answerString: "Unknown" },
          { question: "mood", operator: "=", answerString: "Good" },
        ],
      },
    );
    let result = { options: 0, initial: 0, conditions: 0 };
    const next = produce(doc, (draft) => {
      result = convertStringOptionsToCodes(draft, uidOf(draft, "mood"));
    });
    expect(result).toEqual({ options: 3, initial: 2, conditions: 1 });
    const mood = itemData(next, "mood");
    expect(mood.answerOption).toEqual([
      { valueCoding: { code: "good", display: "Good" } },
      { valueCoding: { code: "option-2" } },
      { valueCoding: { code: "good", display: "Good" } },
    ]);
    expect(at(mood.initial, 2)).toEqual({
      valueCoding: {
        code: "good",
        display: "Good",
        _display: { extension: [] },
      },
    });
    expect(at(mood.initial, 3)).toEqual({
      valueCoding: { code: "good", display: "Good" },
    });
    expect(at(itemData(next, "follow-up").enableWhen, 4)).toEqual({
      question: "mood",
      operator: "=",
      answerCoding: { code: "good" },
    });
  });
});

describe("moving options into a value set", () => {
  it("keeps versions, code and display extensions, and names the value set", () => {
    const doc = docOf({
      linkId: "",
      type: "choice",
      answerOption: [
        {
          valueCoding: {
            system: "http://example.org",
            version: "2",
            _code: { extension: [] },
          },
        },
        {
          valueCoding: {
            system: "http://example.org",
            code: "b",
            display: "B",
          },
        },
      ],
    });
    const uid = defined(doc.items[0], "the item").uid;
    let id: string | undefined;
    const next = produce(doc, (draft) => {
      id = moveOptionsToValueSet(draft, uid)?.id;
    });
    expect(id).toBe("answers");
    expect(next.root.contained).toEqual([
      {
        resourceType: "ValueSet",
        id: "answers",
        status: "active",
        compose: {
          include: [
            {
              system: "http://example.org",
              version: "2",
              concept: [{ _code: { extension: [] } }],
            },
            {
              system: "http://example.org",
              concept: [{ code: "b", display: "B" }],
            },
          ],
        },
      },
    ]);
  });

  it("makes a valid id out of any text", () => {
    expect(uniqueContainedId(questionnaire(), "!!!")).toBe("value-set");
    expect(
      uniqueContainedId(
        questionnaire({ contained: [{ resourceType: "ValueSet", id: "a-b" }] }),
        "a b",
      ),
    ).toBe("a-b-2");
  });
});

describe("tree operations", () => {
  const doc = docOf(
    {
      linkId: "g",
      type: "group",
      item: [
        {
          linkId: "inner",
          type: "group",
          item: [{ linkId: "leaf", type: "string" }],
        },
      ],
    },
    { linkId: "d", type: "display" },
    { linkId: "after-display", type: "string" },
  );

  it("finds deeply nested descendants", () => {
    const group = defined(doc.items[0], "the group");
    expect(isDescendant(group, uidOf(doc, "leaf"))).toBe(true);
    expect(isDescendant(group, uidOf(doc, "d"))).toBe(false);
  });

  it("explains why items that no longer exist cannot move", () => {
    expect(whyCannotIndent(doc, "missing")).toBe("The item no longer exists");
    expect(whyCannotOutdent(doc, "missing")).toBe("The item no longer exists");
    expect(whyCannotIndent(doc, uidOf(doc, "after-display"))).toBe(
      "The item above is a display item, and display items cannot contain other items",
    );
    expect(indentItem(doc, "missing")).toBe(false);
    expect(shiftItem(doc, "missing", 1)).toBe(false);
    expect(whyCannotOutdent(doc, uidOf(doc, "d"))).toBe(
      "It is already at the top level",
    );
    expect(whyCannotOutdent(doc, uidOf(doc, "leaf"))).toBeUndefined();
  });

  it("shifts and indents items", () => {
    const shifted = produce(doc, (draft) => {
      expect(shiftItem(draft, uidOf(draft, "after-display"), -1)).toBe(true);
    });
    expect(shifted.items.map((i) => i.data.linkId)).toEqual([
      "g",
      "after-display",
      "d",
    ]);
    const indented = produce(shifted, (draft) => {
      expect(indentItem(draft, uidOf(draft, "after-display"))).toBe(true);
    });
    expect(indented.items.map((i) => i.data.linkId)).toEqual(["g", "d"]);
    expect(
      defined(indented.items[0], "group").children.map((i) => i.data.linkId),
    ).toEqual(["inner", "after-display"]);
  });
});

const EXTENSION_LABELS: Record<string, string | undefined> = {
  "http://example.org/label": "Slider label",
  "http://example.org/unit": "UCUM unit",
};

describe("change descriptions", () => {
  const base = (): EditorDocument =>
    docOf(
      {
        linkId: "g",
        type: "group",
        text: "Group",
        item: [{ linkId: "child", type: "string", text: "Child" }],
      },
      { linkId: "a", type: "string", text: "First question" },
      { linkId: "b", type: "string" },
      { linkId: "c", type: "string", text: "x".repeat(40) },
    );

  it("names items by text, linkId or a placeholder", () => {
    const doc = base();
    expect(itemName(undefined)).toBe("an item");
    expect(itemName(findItem(doc, uidOf(doc, "b"))?.item)).toBe("“b”");
    expect(itemName(findItem(doc, uidOf(doc, "c"))?.item)).toBe(
      `“${"x".repeat(31)}…”`,
    );
    expect(
      itemName({
        uid: "u",
        data: { type: "string", linkId: "" },
        children: [],
      }),
    ).toBe("an item");
  });

  it("describes reordered items and points at the selected one", () => {
    const before = base();
    const after = produce(before, (draft) => {
      const [first, second] = draft.items;
      draft.items[0] = defined(second, "second");
      draft.items[1] = defined(first, "first");
    });
    const change = diffDocuments(before, after);
    expect(change.moved).toHaveLength(1);
    expect(describeChange(before, after)).toMatch(/^Moved /);
    const selected = defined(change.moved[0], "the moved item");
    expect(focusOfChange(before, after, selected)).toEqual({
      select: selected,
      elements: [],
      extensionUrls: [],
      paths: [],
      rows: [selected],
    });
    expect(describeChange(before, before)).toBe("No visible change");
  });

  it("names changed extensions, unknown elements and several fields", () => {
    const before = base();
    const a = uidOf(before, "a");
    const edit = (recipe: (data: Record<string, unknown>) => void) =>
      produce(before, (draft) => {
        recipe(defined(findItem(draft, a), "a").item.data);
      });
    const labelled = edit((d) => {
      d.extension = [
        { url: "http://example.org/label", valueString: "x" },
        { url: "http://example.org/unit", valueString: "y" },
        "not an extension",
        { url: 5 },
      ];
    });
    expect(
      describeChange(before, labelled, {
        extensionLabel: (url) => EXTENSION_LABELS[url],
      }),
    ).toBe("Changed 3 fields of “First question”");
    expect(
      describeChange(
        before,
        edit((d) => {
          d.extension = [{ url: "http://example.org/label", valueString: "x" }];
        }),
        { extensionLabel: () => "Slider label" },
      ),
    ).toBe("Changed slider label of “First question”");
    expect(
      describeChange(
        before,
        edit((d) => {
          d.extension = [{ url: "http://example.org/label", valueString: "x" }];
          d._text = { extension: [] };
        }),
      ),
    ).toBe("Changed an extension and _text of “First question”");
  });

  it("describes removed extensions, nested edits and value set edits", () => {
    const before = fromQuestionnaire(
      questionnaire({
        contained: [
          {
            resourceType: "ValueSet",
            id: "colors",
            status: "active",
            compose: { include: [{ system: "s", concept: [{ code: "red" }] }] },
          },
        ],
        extension: [{ url: "http://example.org/a", valueString: "a" }],
        item: [
          {
            linkId: "q",
            type: "choice",
            text: "Color",
            answerOption: [{ valueCoding: { system: "s", code: "red" } }],
          },
          { linkId: "v", type: "choice", answerValueSet: "#colors" },
        ],
      }),
    );
    const q = uidOf(before, "q");
    const recoded = produce(before, (draft) => {
      const option = at(
        defined(findItem(draft, q), "q").item.data.answerOption,
        0,
      );
      option.valueCoding = { system: "s", code: "blue" };
    });
    expect(diffDocuments(before, recoded).changed[0]?.paths).toEqual([
      "answerOption[0].valueCoding.code",
    ]);
    const noExtension = produce(before, (draft) => {
      delete draft.root.extension;
    });
    expect(describeChange(before, noExtension)).toBe(
      "Changed an extension of the questionnaire",
    );
    const renamed = produce(before, (draft) => {
      const vs = at(draft.root.contained, 0) as unknown as { status: string };
      vs.status = "retired";
    });
    expect(describeChange(before, renamed)).toBe("Changed value set #colors");
    const v = uidOf(before, "v");
    expect(focusOfChange(before, renamed, v).select).toBe(v);
    expect(focusOfChange(before, renamed, q).select).toBeNull();
    expect(focusOfChange(before, renamed).select).toBeNull();
  });

  it("counts changes to several items", () => {
    const before = base();
    const after = produce(before, (draft) => {
      for (const item of draft.items) item.data.required = true;
    });
    expect(describeChange(before, after)).toBe("Changed 4 items");
  });

  it("points at the parent of a removed item, or nowhere for a top-level one", () => {
    const before = base();
    const group = uidOf(before, "g");
    const withoutChild = produce(before, (draft) => {
      defined(draft.items[0], "group").children.splice(0, 1);
    });
    expect(focusOfChange(before, withoutChild)).toEqual({
      select: group,
      elements: [],
      extensionUrls: [],
      paths: [],
      rows: [group],
    });
    const withoutTop = produce(before, (draft) => {
      draft.items.splice(3, 1);
    });
    expect(focusOfChange(before, withoutTop)).toEqual({
      elements: [],
      extensionUrls: [],
      paths: [],
      rows: [],
    });
  });
});

describe("editor identifiers", () => {
  it("stay distinct across a large import and a duplicated item", () => {
    const doc = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: Array.from({ length: 300 }, (_, i) => ({
        linkId: `q${String(i)}`,
        type: "group" as const,
        item: [{ linkId: `q${String(i)}-a`, type: "string" as const }],
      })),
    });
    const copied = produce(doc, (draft) => {
      duplicateItem(draft, at(draft.items, 150).uid);
    });
    const uids: string[] = [];
    walkItems(copied.items, (item) => {
      uids.push(item.uid);
      return undefined;
    });
    expect(uids).toHaveLength(602);
    expect(new Set(uids).size).toBe(602);
    for (const uid of uids) expect(uid).toMatch(/^i[0-9a-z]+[0-9a-z]{7}$/);
  });

  it("encode the whole random value in a fixed-width suffix", () => {
    const random = vi.spyOn(crypto, "getRandomValues");
    try {
      for (const [value, suffix] of [
        [0, "0000000"],
        [0xffffffff, "1z141z3"],
      ] as const) {
        random.mockImplementationOnce((array: ArrayBufferView<ArrayBuffer>) => {
          if (array instanceof Uint32Array) array[0] = value;
          return array;
        });
        expect(newUid().endsWith(suffix)).toBe(true);
      }
    } finally {
      random.mockRestore();
    }
  });
});

describe("editor store", () => {
  it("accepts an editor document or a Questionnaire and keeps its own copy", () => {
    const doc = createEmptyDocument();
    const stored = createEditorStore(doc).getState().document;
    expect(stored).toEqual(doc);
    expect(stored).not.toBe(doc);
    expect(
      toQuestionnaire(createEditorStore(questionnaire()).getState().document),
    ).toEqual(questionnaire());
    expect(doc.root.title).toBe("Untitled questionnaire");
  });

  it("names a coalesced step after its latest label", () => {
    const store = createEditorStore(questionnaire());
    store.updateRoot(
      (d) => {
        d.title = "A";
      },
      { coalesce: "title", label: "Typed" },
    );
    store.updateRoot(
      (d) => {
        d.title = "AB";
      },
      { coalesce: "title", label: "Changed title" },
    );
    store.updateRoot(
      (d) => {
        d.title = "ABC";
      },
      { coalesce: "title" },
    );
    const { undo } = store.getHistory();
    expect(undo.map((s) => s.label)).toEqual(["Changed title"]);
    expect(store.getState().document.root.title).toBe("ABC");
  });

  it("updates an item's data", () => {
    const store = createEditorStore(
      questionnaire({ item: [{ linkId: "q", type: "string" }] }),
    );
    const uid = uidOf(store.getState().document, "q");
    store.updateItem(uid, (d) => {
      d.text = "Asked";
    });
    expect(toQuestionnaire(store.getState().document).item).toEqual([
      { linkId: "q", type: "string", text: "Asked" },
    ]);
  });

  it("ignores item updates for items that no longer exist", () => {
    const store = createEditorStore(questionnaire());
    const before = store.getState().document;
    store.updateItem("missing", (d) => {
      d.text = "never";
    });
    expect(store.getState().document).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });
});
