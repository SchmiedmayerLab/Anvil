//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  evaluateCondition,
  fromQuestionnaire,
  indentItem,
  parseQuestionnaireJson,
  toQuestionnaire,
  validateQuestionnaire,
  walkItems,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { produce } from "immer";
import { AnvilEditor } from "../src";
import { defined } from "../src/assert";
import { at, doNothing, query } from "./helpers";

afterEach(cleanup);

const withItem = (item: Record<string, unknown>) =>
  JSON.stringify({
    resourceType: "Questionnaire",
    status: "draft",
    item: [item],
  });

describe("import rejects shapes the editor cannot show", () => {
  it.each([
    [
      "extension",
      {
        linkId: "a",
        type: "string",
        extension: { url: "x", valueString: "y" },
      },
      /item\[0\]\.extension must be an array/,
    ],
    [
      "enableWhen",
      { linkId: "a", type: "string", enableWhen: { question: "b" } },
      /enableWhen must be an array/,
    ],
    [
      "initial",
      { linkId: "a", type: "string", initial: "x" },
      /initial must be an array/,
    ],
    [
      "answerOption entries",
      { linkId: "a", type: "choice", answerOption: [null] },
      /answerOption\[0\] must be an object/,
    ],
    [
      "text",
      { linkId: "a", type: "string", text: { de: "Hallo" } },
      /text must be a string/,
    ],
  ])("%s", (_, item, message) => {
    const result = parseQuestionnaireJson(withItem(item));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it("still accepts invalid-but-representable FHIR", () => {
    expect(
      parseQuestionnaireJson(
        withItem({ linkId: "a", type: "nonsense", required: "yes" }),
      ).ok,
    ).toBe(true);
  });
});

describe("validation of arbitrary JSON", () => {
  it("does not throw on null entries", () => {
    const issues = validateQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "a",
          type: "choice",
          text: "A",
          answerOption: [null, { valueString: "x" }],
          enableWhen: [null],
          initial: [null],
        },
      ],
    });
    expect(issues.some((i) => i.code === "anvil.validator-crashed")).toBe(
      false,
    );
    expect(
      issues.some((i) => i.path === "Questionnaire.item[0].answerOption[0]"),
    ).toBe(true);
  });
});

describe("store", () => {
  const q: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    title: "T",
    item: [
      { linkId: "a", type: "display", text: "Hi" },
      { linkId: "b", type: "string", text: "B" },
    ],
  };

  it("accepts recipes that return a value", () => {
    const store = createEditorStore(q);
    store.updateRoot((d) => (d.title = "New"));
    store.update((d) => (d.root.version = "2"));
    expect(toQuestionnaire(store.getState().document)).toMatchObject({
      title: "New",
      version: "2",
    });
  });

  it("restores the revision when an import is undone", () => {
    const store = createEditorStore(q);
    store.load({ resourceType: "Questionnaire", status: "draft" });
    expect(store.getState().revision).toBe(1);
    store.undo();
    expect(store.getState().revision).toBe(0);
    store.redo();
    expect(store.getState().revision).toBe(1);
  });

  it("does not indent an item under a display item", () => {
    const doc = fromQuestionnaire(q);
    const next = produce(doc, (d) => {
      expect(indentItem(d, at(d.items, 1).uid)).toBe(false);
    });
    expect(next).toBe(doc);
  });
});

describe("enableWhen", () => {
  it('"!=" holds only when no answer equals the value', () => {
    const answers = new Map([
      [
        "q",
        [
          { type: "String", value: "a" },
          { type: "String", value: "b" },
        ],
      ],
    ]);
    expect(
      evaluateCondition(
        { question: "q", operator: "!=", answerString: "a" },
        answers,
      ),
    ).toBe(false);
    expect(
      evaluateCondition(
        { question: "q", operator: "!=", answerString: "c" },
        answers,
      ),
    ).toBe(true);
  });
});

describe("<AnvilEditor>", () => {
  const q: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "x", type: "string", text: "X" },
      {
        linkId: "g",
        type: "group",
        text: "G",
        item: [{ linkId: "c1", type: "string", text: "C1" }],
      },
    ],
  };

  it('drops "after" an expanded group as its first child', () => {
    const store = createEditorStore(q);
    const { container } = render(<AnvilEditor store={store} />);
    const uids = new Map<string, string>();
    walkItems(store.getState().document.items, (i) => {
      uids.set(i.data.linkId, i.uid);
      return undefined;
    });
    const uid = (linkId: string) =>
      defined(uids.get(linkId), `the uid of ${linkId}`);
    const row = (linkId: string) =>
      query(container, `.anvil-row-item[data-uid="${uid(linkId)}"]`);
    // jsdom has no layout, so every drop position resolves to "after".
    const dataTransfer = {
      setData: doNothing,
      getData: () => "",
      types: [] as string[],
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(row("x"), { dataTransfer });
    fireEvent.dragOver(row("g"), { dataTransfer });
    fireEvent.drop(row("g"), { dataTransfer });
    const out = toQuestionnaire(store.getState().document);
    const items = defined(out.item, "the items");
    expect(items.map((i) => i.linkId)).toEqual(["g"]);
    expect(
      defined(at(items, 0).item, "the group items").map((i) => i.linkId),
    ).toEqual(["x", "c1"]);
  });

  it("leaves ⌘Z alone outside the editor and in text fields", () => {
    const store = createEditorStore(q);
    const host = document.createElement("input");
    document.body.append(host);
    const { getByLabelText } = render(<AnvilEditor store={store} />);
    act(() => {
      store.updateRoot((d) => {
        d.title = "Changed";
      });
    });

    fireEvent.keyDown(host, { key: "z", metaKey: true });
    fireEvent.keyDown(getByLabelText("Title"), { key: "z", metaKey: true });
    expect(store.getState().document.root.title).toBe("Changed");

    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(store.getState().document.root.title).toBeUndefined();
    host.remove();
  });
});
