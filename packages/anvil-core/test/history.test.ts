//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { produce } from "immer";
import {
  createEditorStore,
  describeChange,
  focusOfChange,
  fromQuestionnaire,
  moveItem,
  removeItem,
  renameLinkIdReferences,
  setExtensionValue,
  shiftItem,
  toQuestionnaire,
  type EditorDocument,
  type Questionnaire,
} from "../src";
import { at } from "./helpers";

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Check-in",
  item: [
    { linkId: "mood", type: "string", text: "How do you feel?" },
    {
      linkId: "group",
      type: "group",
      text: "More",
      item: [
        { linkId: "sleep", type: "boolean", text: "Slept well?" },
        {
          linkId: "why",
          type: "string",
          text: "Why not?",
          enableWhen: [
            { question: "sleep", operator: "=", answerBoolean: false },
          ],
        },
      ],
    },
  ],
};

const doc = fromQuestionnaire(q);
const change = (recipe: (d: EditorDocument) => void) =>
  produce(doc, (d) => {
    recipe(d);
  });

describe("describing changes", () => {
  it("names the field and the item", () => {
    expect(
      describeChange(
        doc,
        change((d) => {
          at(d.items, 0).data.text = "Mood?";
        }),
      ),
    ).toBe("Changed text of “Mood?”");
    expect(
      describeChange(
        doc,
        change((d) => {
          at(d.items, 0).data.text = "Mood?";
          at(d.items, 0).data.prefix = "1.";
        }),
      ),
    ).toBe("Changed text and prefix of “Mood?”");
    expect(
      describeChange(
        doc,
        change((d) => {
          d.root.title = "Other";
        }),
      ),
    ).toBe("Changed title of the questionnaire");
  });

  it("describes structure changes", () => {
    expect(
      describeChange(
        change((d) => {
          removeItem(d, at(d.items, 0).uid);
        }),
        doc,
      ),
    ).toBe("Added “How do you feel?”");
    expect(
      describeChange(
        doc,
        change((d) => {
          removeItem(d, at(d.items, 1).uid);
        }),
      ),
    ).toBe("Deleted “More”");
    expect(
      describeChange(
        doc,
        change((d) => {
          moveItem(d, at(d.items, 0).uid, {
            parentUid: at(d.items, 1).uid,
            index: 2,
          });
        }),
      ),
    ).toBe("Moved “How do you feel?”");
  });

  it("ignores the conditions a rename updates, and names extensions", () => {
    const renamed = change((d) => {
      at(at(d.items, 1).children, 0).data.linkId = "slept";
      renameLinkIdReferences(d, "sleep", "slept");
    });
    expect(describeChange(doc, renamed)).toBe(
      "Changed link ID of “Slept well?”",
    );
    const url = "http://hl7.org/fhir/StructureDefinition/questionnaire-hidden";
    const hidden = change((d) => {
      setExtensionValue(at(d.items, 0).data, url, "Boolean", true);
    });
    expect(
      describeChange(doc, hidden, {
        extensionLabel: (u) => (u === url ? "Hidden" : undefined),
      }),
    ).toBe("Changed hidden of “How do you feel?”");
  });

  it("points at what changed", () => {
    const edited = change((d) => {
      at(at(d.items, 1).children, 1).data.text = "Why?";
    });
    const why = at(at(doc.items, 1).children, 1).uid;
    expect(focusOfChange(doc, edited)).toEqual({
      select: why,
      elements: ["text"],
      extensionUrls: [],
      paths: [`${why}/text`],
      rows: [why],
    });
    // Undoing an "add": the item is gone, so point at its group.
    const removed = change((d) => {
      removeItem(d, at(at(d.items, 1).children, 0).uid);
    });
    expect(focusOfChange(doc, removed)).toMatchObject({
      select: at(doc.items, 1).uid,
      rows: [at(doc.items, 1).uid],
    });
    expect(
      focusOfChange(
        doc,
        change((d) => {
          d.root.title = "x";
        }),
      ),
    ).toMatchObject({ select: null, elements: ["title"] });
  });
});

describe("store history", () => {
  it("lists steps with labels and undoes or redoes several at once", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 0).uid;
    store.updateItem(uid, (d) => {
      d.text = "A";
    });
    store.update(
      (d) => {
        expect(shiftItem(d, uid, 1)).toBe(true);
      },
      { label: "Moved “A” down" },
    );
    store.updateRoot(
      (d) => {
        d.title = "T";
      },
      {
        label: "Renamed the questionnaire",
      },
    );

    const { undo } = store.getHistory();
    expect(undo.map((s) => s.label)).toEqual([
      "Renamed the questionnaire",
      "Moved “A” down",
      undefined,
    ]);
    const textStep = at(undo, 2);
    expect(describeChange(textStep.before, textStep.after)).toBe(
      "Changed text of “A”",
    );

    store.undo(2);
    expect(toQuestionnaire(store.getState().document).title).toBe("Check-in");
    expect(at(store.getState().document.items, 0).uid).toBe(uid);
    expect(store.getState().lastHistoryMove).toMatchObject({
      kind: "undo",
      steps: [
        { label: "Moved “A” down" },
        { label: "Renamed the questionnaire" },
      ],
    });
    expect(store.getHistory().redo.map((s) => s.label)).toEqual([
      "Moved “A” down",
      "Renamed the questionnaire",
    ]);

    store.redo(5);
    expect(toQuestionnaire(store.getState().document).title).toBe("T");
    expect(store.getState().canRedo).toBe(false);
    store.updateRoot((d) => {
      d.title = "U";
    });
    expect(store.getState().lastHistoryMove).toBeUndefined();
  });

  it("keeps one label for coalesced edits", () => {
    const store = createEditorStore(q);
    const uid = at(store.getState().document.items, 0).uid;
    for (const text of ["H", "Hi"])
      store.updateItem(
        uid,
        (d) => {
          d.text = text;
        },
        { coalesce: "text" },
      );
    expect(store.getHistory().undo).toHaveLength(1);
    store.load(
      { resourceType: "Questionnaire", status: "draft" },
      { label: "Loaded the example" },
    );
    expect(at(store.getHistory().undo, 0).label).toBe("Loaded the example");
  });
});

describe("history focus for a restored ValueSet concept", () => {
  const vsQ: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "vs",
        status: "active",
        compose: {
          include: [
            {
              system: "http://example.org/s",
              concept: [{ code: "x" }, { code: "y" }, { code: "z" }],
            },
          ],
        },
      },
    ],
    item: [
      { linkId: "c", type: "choice", text: "Pick", answerValueSet: "#vs" },
      {
        linkId: "o",
        type: "choice",
        text: "Options",
        answerOption: [{ valueString: "a" }, { valueString: "b" }],
      },
    ],
  };
  const removeCode = (d: EditorDocument) => {
    const valueSet = at(d.root.contained, 0) as unknown as {
      compose: { include: Array<{ concept: unknown[] }> };
    };
    at(valueSet.compose.include, 0).concept.splice(1, 1);
  };

  it("finds the path of an entry that came back", () => {
    const base = fromQuestionnaire(vsQ);
    const without = produce(base, (d) => {
      removeCode(d);
    });
    expect(focusOfChange(without, base).paths).toEqual([
      "root/contained[0].compose.include[0].concept[1]",
    ]);
    // When an entry goes away, the list it was in.
    expect(focusOfChange(base, without).paths).toEqual([
      "root/contained[0].compose.include[0].concept",
    ]);
  });
});

describe("naming value set changes", () => {
  it("names the value set an edit happened in", () => {
    const q2: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      contained: [
        {
          resourceType: "ValueSet",
          id: "freq",
          status: "active",
          compose: { include: [{ system: "s", concept: [{ code: "a" }] }] },
        },
      ],
      item: [{ linkId: "c", type: "choice", answerValueSet: "#freq" }],
    };
    const base = fromQuestionnaire(q2);
    const edited = produce(base, (d) => {
      (at(d.root.contained, 0) as unknown as { title: string }).title =
        "Frequency";
    });
    expect(describeChange(base, edited)).toBe("Changed value set #freq");
  });
});

describe("undo focus after a rename", () => {
  it("points at the renamed item, not the one whose condition followed", () => {
    const q: Questionnaire = {
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "a", type: "boolean", text: "A" },
        {
          linkId: "b",
          type: "string",
          text: "B",
          enableWhen: [{ question: "a", operator: "=", answerBoolean: true }],
        },
      ],
    };
    const before = fromQuestionnaire(q);
    const after = produce(before, (d) => {
      at(d.items, 0).data.linkId = "a2";
      renameLinkIdReferences(d, "a", "a2");
    });
    // Undoing with B selected still shows A's link ID.
    expect(focusOfChange(after, before, at(before.items, 1).uid)).toMatchObject(
      {
        select: at(before.items, 0).uid,
        elements: ["linkId"],
      },
    );
  });
});
