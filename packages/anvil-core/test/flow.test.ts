//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type FlowConditionRow,
  type FlowItemRow,
  type FlowLayout,
  fromQuestionnaire,
  layoutFlow,
  type QuestionnaireItem,
} from "../src";

const layout = (items: QuestionnaireItem[]): FlowLayout =>
  layoutFlow(
    fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: items,
    }),
  );

const itemRows = (flow: FlowLayout): FlowItemRow[] =>
  flow.rows.filter((row): row is FlowItemRow => row.kind === "item");

const conditionRows = (flow: FlowLayout): FlowConditionRow[] =>
  flow.rows.filter((row): row is FlowConditionRow => row.kind === "condition");

/** The rows as short strings: an item's linkId, or `linkId#index` for a condition. */
const rowNames = (flow: FlowLayout): string[] =>
  flow.rows.map((row) => {
    const owner = itemRows(flow).find((r) =>
      row.kind === "item" ? r === row : r.item.uid === row.uid,
    );
    const linkId = owner?.item.data.linkId ?? "?";
    return row.kind === "item" ? linkId : `${linkId}#${row.condition.index}`;
  });

const reachable = (flow: FlowLayout): Record<string, boolean> =>
  Object.fromEntries(
    itemRows(flow).map((row) => [row.item.data.linkId, row.reachable]),
  );

const yes = { valueCoding: { code: "y", display: "Yes" } };
const no = { valueCoding: { code: "n", display: "No" } };

describe("flow layout", () => {
  it("lists items in document order with their conditions after each item", () => {
    const flow = layout([
      {
        linkId: "smoke",
        type: "choice",
        text: "Do you smoke?",
        answerOption: [yes, no],
      },
      {
        linkId: "packs",
        type: "integer",
        enableWhen: [
          { question: "smoke", operator: "=", answerCoding: { code: "y" } },
        ],
      },
      { linkId: "end", type: "display", text: "Thanks" },
    ]);
    expect(rowNames(flow)).toEqual(["smoke", "packs", "packs#0", "end"]);
    expect(flow.edges).toEqual([
      {
        from: 0,
        to: 2,
        lane: 0,
        sourceUid: flow.rows[0]?.kind === "item" ? flow.rows[0].item.uid : "",
        targetUid: flow.rows[1]?.kind === "item" ? flow.rows[1].item.uid : "",
        index: 0,
        status: "ok",
      },
    ]);
    const [condition] = conditionRows(flow);
    expect(condition?.condition).toMatchObject({
      question: "smoke",
      operator: "=",
      // The display comes from the source's matching answer option.
      answer: "Yes (y)",
      status: "ok",
    });
    expect(itemRows(flow)[0]?.dependents).toEqual([
      { uid: itemRows(flow)[1]?.item.uid, index: 0 },
    ]);
    expect(flow.lanes).toBe(1);
  });

  it("nests the items and conditions of groups one level deeper", () => {
    const flow = layout([
      { linkId: "consent", type: "boolean" },
      {
        linkId: "health",
        type: "group",
        enableWhen: [
          { question: "consent", operator: "=", answerBoolean: true },
        ],
        item: [
          { linkId: "sleep", type: "integer" },
          {
            linkId: "naps",
            type: "group",
            item: [
              {
                linkId: "nap-length",
                type: "integer",
                enableWhen: [
                  { question: "sleep", operator: "<", answerInteger: 6 },
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(rowNames(flow)).toEqual([
      "consent",
      "health",
      "health#0",
      "sleep",
      "naps",
      "nap-length",
      "nap-length#0",
    ]);
    expect(flow.rows.map((row) => row.depth)).toEqual([0, 0, 1, 1, 1, 2, 3]);
    const naps = itemRows(flow)[3];
    expect(itemRows(flow)[4]?.parentUid).toBe(naps?.item.uid);
    expect(conditionRows(flow)[1]?.condition.answer).toBe("6");
  });

  it("keeps every condition of an item with its behavior", () => {
    const flow = layout([
      { linkId: "age", type: "integer" },
      { linkId: "name", type: "string" },
      {
        linkId: "both",
        type: "string",
        enableBehavior: "any",
        enableWhen: [
          { question: "age", operator: ">=", answerInteger: 18 },
          { question: "name", operator: "=", answerString: "Ada" },
          { question: "name", operator: "exists", answerBoolean: false },
        ],
      },
      {
        linkId: "default",
        type: "string",
        enableWhen: [
          { question: "age", operator: "exists", answerBoolean: true },
          { question: "name", operator: "!=", answerString: "x" },
        ],
      },
    ]);
    const [, , both, fallback] = itemRows(flow);
    expect(both?.behavior).toBe("any");
    // Without an enableBehavior, every condition must hold, as in the preview.
    expect(fallback?.behavior).toBe("all");
    expect(conditionRows(flow).map((row) => row.condition)).toMatchObject([
      { index: 0, operator: ">=", answer: "18", answered: undefined },
      { index: 1, operator: "=", answer: "“Ada”" },
      { index: 2, operator: "exists", answer: undefined, answered: false },
      { index: 0, operator: "exists", answered: true },
      { index: 1, operator: "!=", answer: "“x”" },
    ]);
    expect(itemRows(flow)[1]?.dependents.map((d) => d.index)).toEqual([
      1, 2, 1,
    ]);
    expect(flow.edges).toHaveLength(5);
  });

  it("flags missing, later, self and non-question references", () => {
    const flow = layout([
      {
        linkId: "a",
        type: "string",
        enableWhen: [
          { question: "nowhere", operator: "exists", answerBoolean: true },
          { question: "b", operator: "=", answerString: "x" },
          { question: "a", operator: "exists", answerBoolean: true },
          { question: "intro", operator: "exists", answerBoolean: true },
        ],
        enableBehavior: "any",
      },
      { linkId: "b", type: "string" },
      { linkId: "intro", type: "display" },
    ]);
    expect(conditionRows(flow).map((row) => row.condition.status)).toEqual([
      "missing",
      "later",
      "self",
      "not-a-question",
    ]);
    // A missing item has no row to draw an edge from.
    expect(flow.edges.map((edge) => [edge.from, edge.to, edge.status])).toEqual(
      [
        [5, 2, "later"],
        [0, 3, "self"],
        [6, 4, "not-a-question"],
      ],
    );
    expect(conditionRows(flow)[0]?.condition.sourceUid).toBeUndefined();
  });

  it("finds items that can never be enabled", () => {
    const flow = layout([
      { linkId: "q", type: "boolean" },
      {
        linkId: "missing",
        type: "string",
        enableWhen: [{ question: "gone", operator: "=", answerString: "x" }],
      },
      {
        linkId: "unanswered",
        type: "string",
        // Holds while "gone" has no answer, which is always.
        enableWhen: [
          { question: "gone", operator: "exists", answerBoolean: false },
        ],
      },
      {
        linkId: "chain",
        type: "string",
        enableWhen: [
          { question: "missing", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "either",
        type: "string",
        enableBehavior: "any",
        enableWhen: [
          { question: "missing", operator: "exists", answerBoolean: true },
          { question: "q", operator: "=", answerBoolean: true },
        ],
      },
      {
        linkId: "wrong-type",
        type: "string",
        enableWhen: [{ question: "q", operator: "=", answerInteger: 1 }],
      },
      {
        linkId: "wrong-type-not-equal",
        type: "string",
        enableWhen: [{ question: "q", operator: "!=", answerInteger: 1 }],
      },
      {
        linkId: "group",
        type: "group",
        enableWhen: [
          { question: "intro", operator: "exists", answerBoolean: true },
        ],
        item: [{ linkId: "inside", type: "string" }],
      },
      { linkId: "intro", type: "display" },
    ]);
    expect(reachable(flow)).toEqual({
      q: true,
      missing: false,
      unanswered: true,
      chain: false,
      either: true,
      "wrong-type": false,
      "wrong-type-not-equal": true,
      group: false,
      inside: false,
      intro: true,
    });
  });

  it("treats cycles and conditions on an item's own children as never enabled", () => {
    const flow = layout([
      {
        linkId: "a",
        type: "string",
        enableWhen: [
          { question: "b", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "b",
        type: "string",
        enableWhen: [
          { question: "a", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "self",
        type: "string",
        enableWhen: [
          { question: "self", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "outer",
        type: "group",
        enableWhen: [{ question: "child", operator: "=", answerBoolean: true }],
        item: [{ linkId: "child", type: "boolean" }],
      },
      { linkId: "free", type: "string" },
    ]);
    expect(reachable(flow)).toEqual({
      a: false,
      b: false,
      self: false,
      outer: false,
      child: false,
      free: true,
    });
    expect(conditionRows(flow).map((row) => row.condition.status)).toEqual([
      "later",
      "ok",
      "self",
      "later",
    ]);
  });

  it("gives overlapping edges different lanes and lets edges from one item share a trunk", () => {
    const flow = layout([
      { linkId: "a", type: "boolean" },
      { linkId: "b", type: "boolean" },
      {
        linkId: "c",
        type: "string",
        enableWhen: [
          { question: "b", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "d",
        type: "string",
        enableWhen: [
          { question: "a", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "e",
        type: "string",
        enableWhen: [
          { question: "a", operator: "exists", answerBoolean: true },
        ],
      },
    ]);
    const lane = (target: string) =>
      flow.edges.find(
        (edge) =>
          itemRows(flow).find((r) => r.item.uid === edge.targetUid)?.item.data
            .linkId === target,
      )?.lane;
    // b → c is the shortest and takes the inner lane; a's edges pass it outside, together.
    expect([lane("c"), lane("d"), lane("e")]).toEqual([0, 1, 1]);
    expect(flow.lanes).toBe(2);
    for (const x of flow.edges)
      for (const y of flow.edges) {
        if (x === y || x.lane !== y.lane || x.from === y.from) continue;
        const overlap =
          Math.min(x.from, x.to) <= Math.max(y.from, y.to) &&
          Math.min(y.from, y.to) <= Math.max(x.from, x.to);
        expect(overlap).toBe(false);
      }
  });

  it("separates edges that leave one item in opposite directions", () => {
    const flow = layout([
      {
        linkId: "before",
        type: "string",
        enableWhen: [
          { question: "mid", operator: "exists", answerBoolean: true },
        ],
      },
      { linkId: "mid", type: "boolean" },
      {
        linkId: "after",
        type: "string",
        enableWhen: [
          { question: "mid", operator: "exists", answerBoolean: true },
        ],
      },
    ]);
    // Both edges touch the row of "mid", so they cannot share a lane.
    expect(flow.edges.map((edge) => edge.lane)).toEqual([0, 1]);
  });

  it("tolerates imported conditions that are not objects or lack fields", () => {
    const flow = layout([
      { linkId: "q", type: "string" },
      {
        linkId: "odd",
        type: "string",
        enableWhen: [
          "not a condition",
          { operator: "between" },
          { question: 7, operator: "=" },
        ] as unknown as QuestionnaireItem["enableWhen"],
      },
    ]);
    expect(conditionRows(flow).map((row) => row.condition)).toMatchObject([
      { index: 1, question: "", operator: undefined, status: "missing" },
      {
        index: 2,
        question: "",
        operator: "=",
        answer: undefined,
        status: "missing",
      },
    ]);
    expect(reachable(flow)).toEqual({ q: true, odd: false });
    expect(flow.edges).toEqual([]);
    expect(layout([])).toEqual({ rows: [], edges: [], lanes: 0 });
  });

  it("refers to the first item when linkIds repeat", () => {
    const flow = layout([
      { linkId: "dup", type: "boolean" },
      { linkId: "dup", type: "boolean" },
      {
        linkId: "t",
        type: "string",
        enableWhen: [{ question: "dup", operator: "=", answerBoolean: true }],
      },
    ]);
    expect(flow.edges[0]?.from).toBe(0);
    expect(conditionRows(flow)[0]?.condition.answer).toBe("true");
  });

  it("counts items the initial answers enable as reachable, like the preview", () => {
    const flow = layout([
      {
        linkId: "a",
        type: "boolean",
        initial: [{ valueBoolean: true }],
        enableWhen: [
          { question: "b", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "b",
        type: "boolean",
        initial: [{ valueBoolean: true }],
        enableWhen: [
          { question: "a", operator: "exists", answerBoolean: true },
        ],
      },
      {
        linkId: "s",
        type: "boolean",
        initial: [{ valueBoolean: true }],
        enableWhen: [{ question: "s", operator: "=", answerBoolean: true }],
      },
    ]);
    expect(reachable(flow)).toEqual({ a: true, b: true, s: true });
  });

  it("lets any enabled item with a repeated linkId answer a condition", () => {
    const flow = layout([
      {
        linkId: "d",
        type: "boolean",
        enableWhen: [
          { question: "gone", operator: "exists", answerBoolean: true },
        ],
      },
      { linkId: "d", type: "boolean" },
      {
        linkId: "t",
        type: "string",
        enableWhen: [{ question: "d", operator: "=", answerBoolean: true }],
      },
    ]);
    expect(itemRows(flow).map((row) => row.reachable)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it("finds comparisons that never match", () => {
    const flow = layout([
      {
        linkId: "c",
        type: "choice",
        answerOption: [yes, no],
      },
      {
        linkId: "ordered-coding",
        type: "string",
        enableWhen: [
          { question: "c", operator: ">", answerCoding: { code: "y" } },
        ],
      },
      {
        linkId: "text-boolean",
        type: "string",
        enableWhen: [
          {
            question: "c",
            operator: "exists",
            answerBoolean: "true" as unknown as boolean,
          },
        ],
      },
    ]);
    expect(reachable(flow)).toMatchObject({
      "ordered-coding": false,
      "text-boolean": false,
    });
  });

  it("tolerates imported values of the wrong type", () => {
    const flow = layout([
      {
        linkId: "c",
        type: "choice",
        answerOption: { valueCoding: { code: "y" } },
      } as unknown as QuestionnaireItem,
      {
        linkId: "nulls",
        type: "choice",
        answerOption: [
          null,
          3,
          "s",
          { valueString: "a", initialSelected: true },
        ],
      } as unknown as QuestionnaireItem,
      {
        linkId: "t",
        type: "string",
        enableWhen: [
          { question: "c", operator: "=", answerCoding: null },
          {
            question: "c",
            operator: "=",
            answerCoding: { code: 5, display: {} },
          },
        ],
        enableBehavior: "any",
      } as unknown as QuestionnaireItem,
      {
        linkId: "odd",
        type: "string",
        enableWhen: { question: "c" },
      } as unknown as QuestionnaireItem,
    ]);
    expect(conditionRows(flow).map((row) => row.condition.answer)).toEqual([
      undefined,
      "",
    ]);
    expect(reachable(flow)).toEqual({
      c: true,
      nulls: true,
      t: true,
      odd: true,
    });
  });
});
