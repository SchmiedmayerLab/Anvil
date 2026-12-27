//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { produce } from "immer";
import {
  canonicalizeQuestionnaire,
  collectLinkIds,
  duplicateItem,
  findItem,
  fromQuestionnaire,
  indentItem,
  moveItem,
  outdentItem,
  parseQuestionnaireJson,
  prepareForExport,
  pruneEmpty,
  renameLinkIdReferences,
  serializeQuestionnaire,
  suggestFileName,
  toQuestionnaire,
  type EditorDocument,
  type Questionnaire,
} from "../src";
import { defined } from "../src/assert";
import sample from "./fixtures/sample.json";
import { at } from "./helpers";

const q = sample as unknown as Questionnaire;

const linkIds = (doc: EditorDocument): string[][] =>
  doc.items.map((i) => [
    i.data.linkId,
    ...i.children.map((c) => c.data.linkId),
  ]);

describe("import", () => {
  it("parses a Questionnaire", () => {
    const result = parseQuestionnaireJson(JSON.stringify(q));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.questionnaires).toHaveLength(1);
  });

  it.each([
    [
      '{"resourceType":"Questionnaire","status":"draft","status":"active"}',
      "status",
    ],
    [
      '{"resourceType":"Questionnaire","status":"draft","unknown":[{"a":1,"\\u0061":2}]}',
      "a",
    ],
  ])("rejects duplicate JSON members in %s", (text, member) => {
    expect(parseQuestionnaireJson(text)).toEqual({
      ok: false,
      error: `Invalid JSON: Repeated JSON member "${member}"`,
    });
  });

  it("reports JSON syntax errors with a line number", () => {
    const result = parseQuestionnaireJson(
      '{\n  "resourceType": "Questionnaire",\n  oops\n}',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/line 3/);
  });

  it("refuses a resource type that is not a string", () => {
    expect(
      parseQuestionnaireJson('{"resourceType":{"toString":1}}'),
    ).toMatchObject({ ok: false });
  });

  it("refuses a Bundle entry whose version is not a string", () => {
    const entry = [{ version: { toString: 1 } }, {}].map((fields) => ({
      resource: { resourceType: "Questionnaire", ...fields },
    }));
    expect(
      parseQuestionnaireJson(JSON.stringify({ resourceType: "Bundle", entry })),
    ).toMatchObject({ ok: false });
  });

  it("extracts Questionnaires from a Bundle", () => {
    const bundle = {
      resourceType: "Bundle",
      type: "collection",
      entry: [
        { resource: { resourceType: "Patient" } },
        { resource: q },
        { resource: { ...q, id: "two" } },
      ],
    };
    const result = parseQuestionnaireJson(JSON.stringify(bundle));
    expect(result.ok && result.questionnaires.map((x) => x.id)).toEqual([
      "sample-intake",
      "two",
    ]);
  });

  it("rejects other resources and malformed items", () => {
    expect(parseQuestionnaireJson('{"resourceType":"Patient"}').ok).toBe(false);
    expect(parseQuestionnaireJson("[]").ok).toBe(false);
    const bad = parseQuestionnaireJson(
      '{"resourceType":"Questionnaire","status":"draft","item":{"linkId":"a"}}',
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/item must be an array/);
  });
});

describe("round trip", () => {
  it("retains unknown values when exporting by default", () => {
    const resource = {
      ...q,
      futureField: { label: "x", rows: [], value: null },
    };
    expect(JSON.parse(serializeQuestionnaire(resource))).toEqual(resource);
  });

  it("exports exactly what it imported, including unknown elements and primitive extensions", () => {
    const doc = fromQuestionnaire(q);
    const out = prepareForExport(toQuestionnaire(doc));
    expect(out).toEqual(q);
    expect(JSON.stringify(out)).toEqual(
      JSON.stringify(canonicalizeQuestionnaire(q)),
    );
  });

  it("orders keys canonically", () => {
    const messy = {
      item: [
        {
          type: "string",
          text: "Hi",
          linkId: "a",
          extension: [{ valueString: "x", url: "u" }],
        },
      ],
      status: "draft",
      resourceType: "Questionnaire",
      custom: 1,
    } as unknown as Questionnaire;
    const text = serializeQuestionnaire(messy, { indent: 0 });
    expect(text).toBe(
      '{"resourceType":"Questionnaire","status":"draft","item":[{"extension":[{"url":"u","valueString":"x"}],"linkId":"a","text":"Hi","type":"string"}],"custom":1}\n',
    );
  });

  it("prunes empty values but keeps array positions", () => {
    expect(
      pruneEmpty({
        a: "",
        b: [],
        c: {},
        d: { e: undefined },
        f: [null, { g: 1 }],
        h: 0,
        i: false,
      }),
    ).toEqual({
      f: [null, { g: 1 }],
      h: 0,
      i: false,
    });
  });

  it("suggests a file name", () => {
    expect(suggestFileName(q)).toBe("sample-intake.json");
    expect(
      suggestFileName({ resourceType: "Questionnaire", status: "draft" }),
    ).toBe("questionnaire.json");
  });
});

describe("tree operations", () => {
  const doc = fromQuestionnaire(q);
  const uidOf = (d: EditorDocument, linkId: string) => {
    let uid = "";
    const visit = (items: EditorDocument["items"]) =>
      items.forEach((i) => {
        if (i.data.linkId === linkId) uid = i.uid;
        visit(i.children);
      });
    visit(d.items);
    return uid;
  };

  it("moves items between lists", () => {
    const next = produce(doc, (d) => {
      moveItem(d, uidOf(d, "thanks"), {
        parentUid: uidOf(d, "about"),
        index: 0,
      });
    });
    expect(linkIds(next)[0]).toEqual([
      "about",
      "thanks",
      "name",
      "smoker",
      "cigarettes",
    ]);
    expect(linkIds(doc)[0]).toEqual(["about", "name", "smoker", "cigarettes"]);
  });

  it("moves within a list using pre-removal indexes", () => {
    const next = produce(doc, (d) => {
      moveItem(d, uidOf(d, "about"), { parentUid: null, index: 3 });
    });
    expect(next.items.map((i) => i.data.linkId)).toEqual([
      "mood",
      "mood-detail",
      "about",
      "thanks",
    ]);
  });

  it("refuses to move an item into its own descendant", () => {
    const next = produce(doc, (d) => {
      expect(
        moveItem(d, uidOf(d, "about"), {
          parentUid: uidOf(d, "name"),
          index: 0,
        }),
      ).toBe(false);
    });
    expect(next).toBe(doc);
  });

  it("indents and outdents", () => {
    const indented = produce(doc, (d) => {
      indentItem(d, uidOf(d, "mood-detail"));
    });
    expect(linkIds(indented)[1]).toEqual(["mood", "mood-detail"]);
    const outdented = produce(indented, (d) => {
      outdentItem(d, uidOf(d, "mood-detail"));
    });
    expect(outdented.items.map((i) => i.data.linkId)).toEqual([
      "about",
      "mood",
      "mood-detail",
      "thanks",
    ]);
  });

  it("duplicates with unique linkIds and rewires internal conditions", () => {
    const next = produce(doc, (d) => {
      duplicateItem(d, uidOf(d, "about"));
    });
    const copy = at(next.items, 1);
    expect(copy.data.linkId).toBe("about-copy");
    expect(copy.children.map((c) => c.data.linkId)).toEqual([
      "name-copy",
      "smoker-copy",
      "cigarettes-copy",
    ]);
    expect(at(at(copy.children, 2).data.enableWhen, 0).question).toBe(
      "smoker-copy",
    );
    expect(new Set(collectLinkIds(next)).size).toBe(collectLinkIds(next).size);
    expect(copy.uid).not.toBe(at(next.items, 0).uid);
  });

  it("renames enableWhen references", () => {
    const next = produce(doc, (d) => {
      expect(renameLinkIdReferences(d, "mood", "feeling")).toBe(1);
    });
    expect(
      at(
        defined(findItem(next, uidOf(next, "mood-detail")), "the detail item")
          .item.data.enableWhen,
        0,
      ).question,
    ).toBe("feeling");
  });
});
