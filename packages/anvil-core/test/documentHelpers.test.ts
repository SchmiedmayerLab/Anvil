//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { produce } from "immer";
import {
  addValueSet,
  allowedEnableWhenAnswerTypes,
  allowedInitialTypes,
  collectLinkIds,
  defaultValueFor,
  duplicateItem,
  findDependents,
  flattenItems,
  fromQuestionnaire,
  getExtensionValue,
  removeContained,
  setExtensionValue,
  toQuestionnaire,
  uniqueLinkId,
  type Element,
} from "../src";
import { at } from "./helpers";

const doc = fromQuestionnaire({
  resourceType: "Questionnaire",
  status: "draft",
  item: [
    {
      linkId: "group",
      type: "group",
      item: [
        { linkId: "smoker", type: "boolean" },
        {
          linkId: "packs",
          type: "integer",
          enableWhen: [
            { question: "smoker", operator: "=", answerBoolean: true },
          ],
        },
      ],
    },
    {
      linkId: "note",
      type: "display",
      enableWhen: [{ question: "smoker", operator: "exists" }],
    },
    { linkId: "", type: "string" },
  ],
});

describe("item tree helpers", () => {
  it("lists items in document order and the linkIds in use", () => {
    expect(flattenItems(doc.items).map((i) => i.data.linkId)).toEqual([
      "group",
      "smoker",
      "packs",
      "note",
      "",
    ]);
    expect([...collectLinkIds(doc)]).toEqual([
      "group",
      "smoker",
      "packs",
      "note",
    ]);
  });

  it("finds the items whose conditions depend on a question", () => {
    expect(findDependents(doc, "smoker").map((i) => i.data.linkId)).toEqual([
      "packs",
      "note",
    ]);
    expect(findDependents(doc, "packs")).toEqual([]);
  });

  it("picks the next free linkId", () => {
    expect(uniqueLinkId(new Set())).toBe("item-1");
    expect(uniqueLinkId(new Set(["item-1", "item-2"]))).toBe("item-3");
    expect(uniqueLinkId(new Set(["q-1"]), "q")).toBe("q-2");
  });

  it("numbers repeated copies of an item", () => {
    const smoker = at(at(doc.items, 0).children, 0).uid;
    const copied = produce(doc, (draft) => {
      duplicateItem(draft, smoker);
      duplicateItem(draft, smoker);
      duplicateItem(draft, smoker);
    });
    expect(
      toQuestionnaire(copied).item?.[0]?.item?.map((i) => i.linkId),
    ).toEqual([
      "smoker",
      "smoker-copy-3",
      "smoker-copy-2",
      "smoker-copy",
      "packs",
    ]);
  });

  it("drops the contained list with its last resource", () => {
    const changed = produce(doc, (draft) => {
      addValueSet(draft, "colors");
      addValueSet(draft, "sizes");
      removeContained(draft, 0);
    });
    expect(changed.root.contained?.map((r) => r.id)).toEqual(["sizes"]);
    const emptied = produce(changed, (draft) => {
      removeContained(draft, 0);
    });
    expect(emptied.root.contained).toBeUndefined();
    expect(
      produce(doc, (draft) => {
        removeContained(draft, 0);
      }),
    ).toBe(doc);
  });
});

describe("FHIR helpers", () => {
  it("allows the same option and initial types for choice and open-choice questions", () => {
    const choiceTypes = [
      "Coding",
      "String",
      "Integer",
      "Date",
      "Time",
      "Reference",
    ];
    expect(allowedInitialTypes("choice")).toEqual(choiceTypes);
    expect(allowedInitialTypes("open-choice")).toEqual(choiceTypes);
  });

  it("compares conditions on a choice question with the types of its answers", () => {
    const allowed = allowedEnableWhenAnswerTypes;
    const answerOption = [{ valueInteger: 1 }, { valueTime: "08:00:00" }];
    expect(allowed({ type: "choice" })).toEqual(["Coding"]);
    expect(allowed({ type: "open-choice" })).toEqual(["Coding", "String"]);
    expect(allowed({ type: "choice", answerOption })).toEqual([
      "Integer",
      "Time",
    ]);
    expect(allowed({ type: "open-choice", answerOption })).toEqual([
      "String",
      "Integer",
      "Time",
    ]);
    expect(
      allowed({ type: "choice", answerOption, answerValueSet: "#colors" }),
    ).toEqual(["Coding", "Integer", "Time"]);
    expect(
      allowed({
        type: "choice",
        answerOption: [{ valueReference: { reference: "Patient/1" } }],
      }),
    ).toEqual([]);
  });

  it("reads an extension value of any type and removes the last extension", () => {
    const element: Element = {
      extension: [{ url: "a", valueInteger: 3 }, { url: "b" }],
    };
    expect(getExtensionValue(element, "a")).toBe(3);
    expect(getExtensionValue(element, "b")).toBeUndefined();
    expect(getExtensionValue(element, "missing")).toBeUndefined();
    setExtensionValue(element, "a", "Integer", undefined);
    setExtensionValue(element, "b", "String", "");
    expect(element).toEqual({});
  });

  it("creates empty numbers, codings and quantities", () => {
    expect(defaultValueFor("Decimal")).toBe(0);
    expect(defaultValueFor("Integer")).toBe(0);
    expect(defaultValueFor("Coding")).toEqual({ code: "" });
    expect(defaultValueFor("Quantity")).toEqual({ value: 0 });
  });
});
