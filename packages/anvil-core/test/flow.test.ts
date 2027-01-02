//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type AnswerMap,
  type EditorDocument,
  type FlowConditionRow,
  type FlowItemRow,
  type FlowLayout,
  fromQuestionnaire,
  initialAnswerMap,
  layoutFlow,
  previewEnablement,
  type Questionnaire,
  type QuestionnaireItem,
  type QuestionnaireEnableWhen,
  validateQuestionnaire,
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
    // Flow joins conditions without an enableBehavior as all, and leaves the item unresolved.
    expect(fallback?.behavior).toBe("all");
    expect(fallback?.unresolved).toBe(true);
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

  it('counts "!=" on a question that is never shown as holding', () => {
    const flow = layout([
      { linkId: "pick", type: "choice", answerOption: [{ valueString: "a" }] },
      {
        linkId: "never",
        type: "string",
        enableWhen: [{ question: "pick", operator: "=", answerString: "z" }],
      },
      {
        linkId: "equal",
        type: "display",
        enableWhen: [{ question: "never", operator: "=", answerString: "x" }],
      },
      {
        linkId: "different",
        type: "display",
        enableWhen: [{ question: "never", operator: "!=", answerString: "x" }],
      },
    ]);
    expect(reachable(flow)).toEqual({
      pick: true,
      never: false,
      equal: false,
      different: true,
    });
  });

  it("counts conditions that hold without answers on a source behind an expression", () => {
    const flow = layout([
      {
        linkId: "gated",
        type: "string",
        extension: [
          {
            url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
            valueExpression: { language: "text/fhirpath", expression: "true" },
          },
        ],
      },
      {
        linkId: "different",
        type: "display",
        enableWhen: [{ question: "gated", operator: "!=", answerString: "x" }],
      },
      {
        linkId: "unanswered",
        type: "display",
        enableWhen: [
          { question: "gated", operator: "exists", answerBoolean: false },
        ],
      },
      {
        linkId: "equal",
        type: "display",
        enableWhen: [{ question: "gated", operator: "=", answerString: "x" }],
      },
      {
        linkId: "answered",
        type: "display",
        enableWhen: [
          { question: "gated", operator: "exists", answerBoolean: true },
        ],
      },
    ]);
    expect(reachable(flow)).toEqual({
      gated: false,
      different: true,
      unanswered: true,
      equal: false,
      answered: false,
    });
  });

  it("never reaches a condition whose Quantity has a unit code but no system", () => {
    const flow = layout([
      {
        linkId: "weight",
        type: "quantity",
        extension: [
          {
            url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unit",
            valueCoding: { system: "http://unitsofmeasure.org", code: "kg" },
          },
        ],
      },
      {
        linkId: "heavy",
        type: "display",
        enableWhen: [
          {
            question: "weight",
            operator: ">",
            answerQuantity: { value: 100, code: "kg" },
          },
        ],
      },
      {
        linkId: "uncoded",
        type: "display",
        enableWhen: [
          {
            question: "weight",
            operator: ">",
            answerQuantity: { value: 100, unit: "kg" },
          },
        ],
      },
      {
        linkId: "exact",
        type: "display",
        enableWhen: [
          {
            question: "weight",
            operator: "=",
            answerQuantity: { value: 100, code: "kg" },
          },
        ],
      },
    ]);
    expect(reachable(flow)).toEqual({
      weight: true,
      heavy: false,
      uncoded: false,
      exact: false,
    });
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
        // An unresolved question does not count as unanswered.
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
      unanswered: false,
      chain: false,
      either: true,
      "wrong-type": false,
      "wrong-type-not-equal": false,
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

  it.each([
    [{ operator: ">", answerInteger: 10 }, false],
    [{ operator: ">", answerInteger: 1 }, true],
    [{ operator: "!=", answerInteger: 1 }, true],
    [{ operator: "exists", answerBoolean: false }, true],
    [{ operator: "=", answerInteger: 3 }, false, "open-choice"],
    [{ operator: "=", answerString: "3" }, true, "open-choice"],
  ] as const)("reads the options of a choice for %o", (...row) => {
    const [condition, expected, type = "choice"] = row;
    const flow = layout([
      {
        linkId: "q",
        type,
        answerOption: [{ valueInteger: 1 }, { valueInteger: 2 }],
      },
      {
        linkId: "dependent",
        type: "string",
        enableWhen: [{ question: "q", ...condition }],
      },
    ]);
    expect(reachable(flow).dependent).toBe(expected);
  });

  it("reaches a != condition on the only option while the question is unanswered", () => {
    const flow = layout([
      { linkId: "q", type: "choice", answerOption: [{ valueInteger: 1 }] },
      {
        linkId: "dependent",
        type: "string",
        enableWhen: [{ question: "q", operator: "!=", answerInteger: 1 }],
      },
    ]);
    expect(reachable(flow).dependent).toBe(true);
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
    expect(layout([])).toEqual({
      rows: [],
      edges: [],
      lanes: 0,
      complete: true,
      rootExpression: false,
    });
  });

  it("marks a reference to duplicate linkIds as ambiguous", () => {
    const flow = layout([
      { linkId: "dup", type: "boolean" },
      { linkId: "dup", type: "boolean" },
      {
        linkId: "t",
        type: "string",
        enableWhen: [{ question: "dup", operator: "=", answerBoolean: true }],
      },
    ]);
    expect(flow.edges).toEqual([]);
    expect(conditionRows(flow)[0]?.condition.status).toBe("ambiguous");
    expect(conditionRows(flow)[0]?.condition.answer).toBe("true");
  });

  it("marks mutual and self cycles even when defaults satisfy them", () => {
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
    expect(reachable(flow)).toEqual({ a: false, b: false, s: false });
    expect(itemRows(flow).every((row) => row.cyclic)).toBe(true);
  });

  it("leaves conditions on duplicate linkIds unreachable", () => {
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
      false,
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
    expect(
      conditionRows(flow).map(({ condition }) => [
        condition.answer,
        condition.answerUnreadable,
      ]),
    ).toEqual([
      [undefined, true],
      [undefined, true],
    ]);
    expect(reachable(flow)).toEqual({
      c: true,
      nulls: true,
      t: false,
      odd: false,
    });
  });
});

it("marks both an expression gate and its descendants unresolved in Flow", () => {
  const flow = layout([
    {
      linkId: "gate",
      type: "group",
      extension: [
        {
          url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
          valueExpression: { language: "text/fhirpath", expression: "true" },
        },
      ],
      item: [{ linkId: "child", type: "string" }],
    },
  ]);
  expect(
    itemRows(flow).map(({ reachable, unresolved, ancestorExpression }) => [
      reachable,
      unresolved,
      ancestorExpression,
    ]),
  ).toEqual([
    [false, true, false],
    [false, true, true],
  ]);
});

it("never reaches an item beneath a display item", () => {
  const flow = layout([
    {
      linkId: "note",
      type: "display",
      item: [{ linkId: "child", type: "string" }],
    },
  ]);
  expect(reachable(flow)).toEqual({ note: true, child: false });
});

it("evaluates a display item's own conditions beneath a question", () => {
  const helpControl = {
    url: "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl",
    valueCodeableConcept: { coding: [{ code: "help" }] },
  };
  const expression = {
    url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
    valueExpression: { language: "text/fhirpath", expression: "true" },
  };
  const unlisted = {
    question: "options",
    operator: "=" as const,
    answerCoding: { code: "unlisted" },
  };
  const items: QuestionnaireItem[] = [
    {
      linkId: "options",
      type: "choice",
      answerOption: [{ valueCoding: { code: "listed" } }],
      item: [
        { linkId: "help", type: "display", extension: [helpControl] },
        {
          linkId: "impossible",
          type: "display",
          extension: [helpControl],
          enableWhen: [unlisted],
        },
        { linkId: "gated", type: "display", extension: [expression] },
      ],
    },
    {
      linkId: "never",
      type: "string",
      enableWhen: [unlisted],
      item: [
        { linkId: "neverHelp", type: "display", extension: [helpControl] },
      ],
    },
  ];
  expect(
    Object.fromEntries(
      itemRows(layout(items)).map((row) => [
        row.item.data.linkId,
        [row.reachable, row.unresolved],
      ]),
    ),
  ).toEqual({
    options: [true, false],
    help: [true, false],
    impossible: [false, false],
    gated: [false, true],
    never: [false, false],
    neverHelp: [false, false],
  });
  const unevaluated = validateQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    item: items,
  }).filter(({ code }) => code === "anvil.enableWhen.expression-unevaluated");
  expect(unevaluated.map(({ path }) => path)).toEqual([
    "Questionnaire.item[0].item[2]",
  ]);
});

it("propagates unresolved gates in either document direction and keeps decisive all and any", () => {
  const gate = (question: string) =>
    ({ question, operator: "exists", answerBoolean: true }) as const;
  const branch = (
    linkId: string,
    enableWhen: QuestionnaireEnableWhen[],
    enableBehavior?: "all" | "any",
  ): QuestionnaireItem => ({
    linkId,
    type: "string",
    enableWhen,
    enableBehavior,
  });
  const flow = layout([
    branch("transitive", [gate("direct")]),
    branch("direct", [gate("expression")]),
    branch("brokenDependent", [gate("broken")]),
    branch("unansweredUnresolved", [
      { ...gate("broken"), answerBoolean: false },
    ]),
    branch("broken", [gate("missing")]),
    branch("decisiveAny", [gate("transitive"), gate("options")], "any"),
    branch(
      "decisiveAll",
      [
        gate("transitive"),
        {
          question: "options",
          operator: "=",
          answerCoding: { code: "unlisted" },
        },
      ],
      "all",
    ),
    {
      linkId: "options",
      type: "choice",
      answerOption: [{ valueCoding: { code: "listed" } }],
    },
    {
      linkId: "expression",
      type: "boolean",
      extension: [
        {
          url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
          valueExpression: { language: "text/fhirpath", expression: "true" },
        },
      ],
    },
  ]);
  const state = Object.fromEntries(
    itemRows(flow).map(({ item, reachable, unresolved }) => [
      item.data.linkId,
      [reachable, unresolved],
    ]),
  );
  expect(state).toEqual({
    transitive: [false, true],
    direct: [false, true],
    brokenDependent: [false, true],
    // "exists" false holds while the unresolved source is unanswered.
    unansweredUnresolved: [true, false],
    broken: [false, true],
    decisiveAny: [true, false],
    decisiveAll: [false, false],
    options: [true, false],
    expression: [false, true],
  });
});

it("leaves a Quantity gate with a code but no system unresolved", () => {
  const flow = layout([
    { linkId: "weight", type: "quantity" },
    {
      linkId: "code-only",
      type: "display",
      enableWhen: [
        {
          question: "weight",
          operator: ">",
          answerQuantity: { value: 80, code: "kg" },
        },
      ],
    },
    {
      linkId: "coded",
      type: "display",
      enableWhen: [
        {
          question: "weight",
          operator: ">",
          answerQuantity: {
            value: 80,
            system: "http://unitsofmeasure.org",
            code: "kg",
          },
        },
      ],
    },
  ]);
  expect(
    itemRows(flow).map(({ reachable, unresolved }) => [reachable, unresolved]),
  ).toEqual([
    [true, false],
    // The guide cannot evaluate a unit code without its system.
    [false, true],
    [true, false],
  ]);
});

it("looks up Coding displays by exact system and code", () => {
  const flow = layout([
    {
      linkId: "color",
      type: "choice",
      answerOption: [
        {
          valueCoding: {
            system: "http://example.org/colors",
            code: "red",
            display: "Red from system",
          },
        },
        { valueCoding: { code: "red", display: "Red without system" } },
      ],
    },
    {
      linkId: "plain",
      type: "display",
      enableWhen: [
        { question: "color", operator: "=", answerCoding: { code: "red" } },
      ],
    },
    {
      linkId: "coded",
      type: "display",
      enableWhen: [
        {
          question: "color",
          operator: "=",
          answerCoding: { system: "http://example.org/colors", code: "red" },
        },
      ],
    },
  ]);
  expect(conditionRows(flow).map(({ condition }) => condition.answer)).toEqual([
    "Red without system (red)",
    "Red from system (red)",
  ]);
});

it("is incomplete when any condition cannot be evaluated, also one that another decides", () => {
  const items = (answer: object): QuestionnaireItem[] => [
    { linkId: "a", type: "boolean" },
    {
      linkId: "b",
      type: "display",
      enableBehavior: "any",
      enableWhen: [
        { question: "a", operator: "=", answerBoolean: true },
        { question: "a", operator: "=", ...answer },
      ],
    },
  ];
  const mismatched = layout(items({ answerInteger: 1 }));
  expect(reachable(mismatched)).toEqual({ a: true, b: true });
  expect(
    conditionRows(mismatched).map((row) => row.condition.evaluated),
  ).toEqual([true, false]);
  expect(mismatched.complete).toBe(false);
  expect(layout(items({ answerBoolean: false })).complete).toBe(true);
});

it.each([
  ["with their FHIR elements", "http://example.org/answers", 1],
  ["unless they are UCUM displays", "http://unitsofmeasure.org", 0],
])("gives the texts of an answer %s", (_name, system, count) => {
  const element = { extension: [{ url: "http://example.org/x" }] };
  const flow = layout([
    {
      linkId: "a",
      type: "choice",
      answerOption: [
        {
          valueCoding: {
            system,
            code: "y",
            display: "Yes",
            _display: element,
          },
        },
      ],
    },
    {
      linkId: "b",
      type: "display",
      enableWhen: [
        { question: "a", operator: "=", answerCoding: { system, code: "y" } },
      ],
    },
  ]);
  expect(conditionRows(flow)[0]?.condition).toMatchObject({
    answer: "Yes (y)",
    answerCode: "y",
    answerTexts: [{ text: "Yes", element }].slice(0, count),
  });
});

it.each([
  [
    "an expression outside enableWhen",
    "expression",
    { linkId: "a", type: "integer", extension: [{ valueExpression: {} }] },
  ],
  [
    "a coded option without a system",
    "option-system",
    {
      linkId: "a",
      type: "choice",
      answerOption: [{ valueCoding: { code: "y" } }],
    },
  ],
  ["an item without a linkId", "link-id", { type: "string" }],
  ["an item with a blank linkId", "link-id", { linkId: "   ", type: "string" }],
  ["an unknown item type", "type", { linkId: "a", type: "slider" }],
])("is incomplete with %s", (_name, warning, item) => {
  const flow = layout([item] as unknown as QuestionnaireItem[]);
  expect(flow.complete).toBe(false);
  expect(itemRows(flow)[0]?.warnings).toEqual([warning]);
});

it("reports a root expression, but not one in a contained resource", () => {
  const flow = (root: object) =>
    layoutFlow(
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        ...root,
      }),
    );
  const extension = [{ url: "http://example.org/x", valueExpression: {} }];
  expect(flow({ extension })).toMatchObject({
    complete: false,
    rootExpression: true,
  });
  expect(flow({ contained: [{ extension }] }).complete).toBe(true);
});

it("finds an expression in deeply nested extensions", () => {
  const nested = (inner: object) => {
    let extension = inner;
    for (let level = 0; level < 2500; level += 1)
      extension = { url: "http://example.org/x", extension: [extension] };
    return [extension];
  };
  const flow = (deepest: object) =>
    layoutFlow(
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        extension: nested(deepest),
        item: [{ linkId: "a", type: "string", extension: nested(deepest) }],
      } as unknown as Questionnaire),
    );
  expect(flow({ url: "http://example.org/x", valueString: "x" })).toMatchObject(
    { complete: true, rootExpression: false },
  );
  const found = flow({ url: "http://example.org/x", valueExpression: {} });
  expect(found).toMatchObject({ complete: false, rootExpression: true });
  expect(itemRows(found)[0]?.warnings).toEqual(["expression"]);
});

it("stays complete with answer options that are not codings", () => {
  const item = {
    linkId: "a",
    type: "choice",
    answerOption: [{ valueReference: { reference: "Patient/1" } }],
  } as unknown as QuestionnaireItem;
  expect(layout([item]).complete).toBe(true);
});

const UNIT_OPTION =
  "http://hl7.org/fhir/StructureDefinition/questionnaire-unitOption";
const unitOption = (code: string) => ({
  url: UNIT_OPTION,
  valueCoding: { system: "http://unitsofmeasure.org", code },
});

/** A question and a display item that one of its conditions, or another that always holds, enables. */
const dependent = (
  question: object,
  condition: object,
  contained: object[] = [],
) => {
  const doc = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
    contained,
    item: [
      { linkId: "a", ...question },
      { linkId: "other", type: "boolean", initial: [{ valueBoolean: true }] },
      {
        linkId: "b",
        type: "display",
        enableBehavior: "any",
        enableWhen: [
          { question: "a", ...condition },
          { question: "other", operator: "exists", answerBoolean: true },
        ],
      },
    ],
  } as never);
  return { doc, flow: layoutFlow(doc) };
};

/** How Preview evaluates the condition on `a` alone, with the starting answers or others. */
const previewState = (doc: EditorDocument, answers?: AnswerMap) => {
  const [question, , shown] = doc.items;
  if (!question || !shown) return undefined;
  const alone = {
    ...shown,
    data: { ...shown.data, enableWhen: shown.data.enableWhen?.slice(0, 1) },
  };
  const items = [question, alone];
  return previewEnablement(
    items,
    answers ?? initialAnswerMap(items, doc.root),
    doc.root,
  ).get(alone.uid);
};

it.each([
  [
    "an option of another precision",
    {
      type: "choice",
      answerOption: [{ valueDate: "2025", initialSelected: true }],
    },
    { operator: "=", answerDate: "2025-01-01" },
  ],
  [
    "a date of a coarser precision than an entry",
    { type: "date" },
    { operator: ">", answerDate: "2025-03" },
  ],
  [
    "a time with a fraction of a second",
    { type: "dateTime" },
    { operator: "<", answerDateTime: "2025-01-01T10:00:00.5Z" },
  ],
  [
    "an entry of a coarser precision than a full date",
    { type: "date" },
    { operator: "=", answerDate: "2025-03-01" },
  ],
  [
    "an entry with a fraction of a second",
    { type: "time" },
    { operator: "=", answerTime: "12:30:00" },
  ],
  [
    "an entry of a year",
    { type: "dateTime" },
    { operator: "=", answerDateTime: "2025-03-01T12:30:00Z" },
  ],
  [
    "a nested value set code without a system",
    {
      type: "choice",
      answerValueSet: "#v",
      contained: [
        {
          resourceType: "ValueSet",
          id: "v",
          expansion: {
            contains: [
              { system: "urn:a", code: "x", contains: [{ code: "x" }] },
            ],
          },
        },
      ],
    },
    { operator: "=", answerCoding: { system: "urn:a", code: "x" } },
  ],
  [
    "an ordered quantity in another unit",
    { type: "quantity", extension: [unitOption("kg"), unitOption("[lb_av]")] },
    {
      operator: ">",
      answerQuantity: {
        value: 70,
        system: "http://unitsofmeasure.org",
        code: "kg",
      },
    },
  ],
  [
    "an ordered quantity without a coded unit",
    { type: "quantity" },
    { operator: "<=", answerQuantity: { value: 70, unit: "kg" } },
  ],
])(
  "is incomplete with a comparison that is open for %s",
  (_name, item, condition) => {
    const { contained, ...question } = item as {
      type: string;
      contained?: object[];
    };
    const { doc, flow } = dependent(question, condition, contained);
    const [open] = conditionRows(flow);
    expect(open?.condition).toMatchObject({ evaluated: true });
    expect(open?.condition.warnings).toEqual(["open"]);
    expect(flow.complete).toBe(false);
    // Preview leaves the same comparison open for the starting answer, where there is one.
    if ("answerOption" in question)
      expect(previewState(doc)).toBe("notEvaluated");
  },
);

it.each([
  [
    "a quantity in the only unit",
    { type: "quantity", extension: [unitOption("kg")] },
    {
      operator: ">",
      answerQuantity: {
        value: 70,
        system: "http://unitsofmeasure.org",
        code: "kg",
      },
    },
  ],
  [
    "a leap second",
    { type: "time" },
    { operator: "=", answerTime: "23:59:60" },
  ],
  [
    "options of the same precision",
    { type: "choice", answerOption: [{ valueDate: "2025-01-01" }] },
    { operator: "=", answerDate: "2025-01-01" },
  ],
])(
  "stays complete with a comparison that %s decides",
  (_name, question, condition) => {
    expect(dependent(question, condition).flow.complete).toBe(true);
  },
);

it("leaves a comparison with a starting coding without a system open, as Preview does", () => {
  const { doc, flow } = dependent(
    {
      type: "choice",
      answerValueSet: "https://example.org/colors",
      initial: [{ valueCoding: { code: "red" } }],
    },
    { operator: "=", answerCoding: { system: "urn:colors", code: "red" } },
  );
  const [question] = itemRows(flow);
  expect(question?.warnings).toEqual(["option-system"]);
  expect(conditionRows(flow)[0]?.condition.warnings).toEqual(["open"]);
  expect(flow.complete).toBe(false);
  expect(previewState(doc)).toBe("notEvaluated");
});

it.each([
  [
    "a value set code without a system",
    { contains: [{ code: "red", display: "Red" }] },
    {},
    ["option-system"],
  ],
  [
    "a starting coding that takes no system from its value set",
    {
      contains: [
        { system: "urn:a", code: "red" },
        { system: "urn:b", code: "red" },
      ],
    },
    { initial: [{ valueCoding: { code: "red" } }] },
    ["option-system"],
  ],
  [
    "nothing when a starting coding takes the only system of its code",
    { contains: [{ system: "urn:colors", code: "red" }] },
    { initial: [{ valueCoding: { code: "red" } }] },
    [],
  ],
])("warns about %s", (_name, expansion, initial, warnings) => {
  const { flow } = dependent(
    { type: "choice", answerValueSet: "#colors", ...initial },
    { operator: "=", answerCoding: { system: "urn:colors", code: "red" } },
    [{ resourceType: "ValueSet", id: "colors", status: "active", expansion }],
  );
  expect(itemRows(flow)[0]?.warnings).toEqual(warnings);
  expect(flow.complete).toBe(warnings.length === 0);
});

it("can enable an item with a starting answer outside the options", () => {
  const flow = layout([
    {
      linkId: "a",
      type: "choice",
      answerOption: [{ valueCoding: { system: "urn:c", code: "r" } }],
      initial: [{ valueCoding: { system: "urn:c", code: "g" } }],
    },
    {
      linkId: "b",
      type: "display",
      enableWhen: [
        {
          question: "a",
          operator: "=",
          answerCoding: { system: "urn:c", code: "g" },
        },
      ],
    },
  ]);
  expect(reachable(flow)).toEqual({ a: true, b: true });
});

it.each([
  [
    "a type that enableWhen does not allow",
    { answerAttachment: { title: {} } },
  ],
  ["a value of the wrong type", { answerCoding: { code: {} } }],
  ["an empty coding", { answerCoding: { system: "urn:c" } }],
])("marks an answer with %s as unreadable", (_name, answer) => {
  const flow = layout([
    { linkId: "a", type: "string" },
    {
      linkId: "b",
      type: "display",
      enableWhen: [{ question: "a", operator: "=", ...answer }],
    },
  ] as QuestionnaireItem[]);
  expect(conditionRows(flow)[0]?.condition).toMatchObject({
    answer: undefined,
    answerUnreadable: true,
    evaluated: false,
  });
});

it.each([
  ["date", { answerDate: "2025-03-01" }, { type: "Date", value: "2025-03" }],
  ["date", { answerDate: "2025" }, { type: "Date", value: "2025-03-01" }],
  ["time", { answerTime: "12:30:00" }, { type: "Time", value: "12:30:00.5" }],
  [
    "dateTime",
    { answerDateTime: "2025-03-01T12:30:00Z" },
    { type: "DateTime", value: "2025" },
  ],
])(
  "agrees with Preview that an entry in a %s question can leave a comparison open",
  (type, answer, entry) => {
    const doc = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "a", type },
        {
          linkId: "b",
          type: "display",
          enableWhen: [{ question: "a", operator: "=", ...answer }],
        },
      ],
    } as never);
    expect(
      previewEnablement(doc.items, new Map([["a", [entry]]])).get(
        doc.items[1]?.uid ?? "",
      ),
    ).toBe("notEvaluated");
    expect(layoutFlow(doc).complete).toBe(false);
  },
);

it.each([
  ["without an expression", { valueString: "%a" }],
  ["with an expression of the wrong type", { valueExpression: "%a" }],
])("is incomplete with a calculated expression %s", (_name, value) => {
  const flow = layout([
    {
      linkId: "a",
      type: "integer",
      extension: [
        {
          url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression",
          ...value,
        },
      ],
    },
  ] as QuestionnaireItem[]);
  expect(itemRows(flow)[0]?.warnings).toEqual(["expression"]);
  expect(flow.complete).toBe(false);
});

it.each(["", " "])("treats the coding system %j as none", (system) => {
  const coding = { system, code: "y" };
  const flow = layout([
    { linkId: "a", type: "choice", answerOption: [{ valueCoding: coding }] },
    {
      linkId: "b",
      type: "display",
      enableWhen: [{ question: "a", operator: "=", answerCoding: coding }],
    },
  ]);
  expect(itemRows(flow)[0]?.warnings).toEqual(["option-system"]);
  expect(conditionRows(flow)[0]?.condition.warnings).toEqual(["no-system"]);
  expect(flow.complete).toBe(false);
});

it("stays complete with a date question that offers options of its own", () => {
  expect(
    dependent(
      { type: "date", answerOption: [{ valueDate: "2026-01-01" }] },
      { operator: "=", answerDate: "2026-01-01" },
    ).flow.complete,
  ).toBe(true);
});

it("leaves a comparison with a value set that is not contained open, as Preview does", () => {
  const { doc, flow } = dependent(
    { type: "choice", answerValueSet: "https://example.org/colors" },
    { operator: "=", answerCoding: { system: "urn:colors", code: "red" } },
  );
  expect(conditionRows(flow)[0]?.condition.warnings).toEqual(["open"]);
  expect(flow.complete).toBe(false);
  expect(
    previewState(
      doc,
      new Map([
        ["a", [{ type: "Coding", value: { system: "urn:colors", code: "Ω" } }]],
      ]),
    ),
  ).toBe("notEvaluated");
});

it("warns about a unit without a system that a coded condition cannot match", () => {
  const { flow } = dependent(
    {
      type: "quantity",
      extension: [{ url: UNIT_OPTION, valueCoding: { code: "kg" } }],
    },
    {
      operator: "=",
      answerQuantity: {
        value: 70,
        system: "http://unitsofmeasure.org",
        code: "kg",
      },
    },
  );
  expect(itemRows(flow)[0]?.warnings).toEqual(["option-system"]);
  expect(flow.complete).toBe(false);
});

it.each([
  ["an omitted", { code: "kg" }],
  ["an empty", { system: "", code: "kg" }],
  ["a null", { system: null, code: "kg" }],
  ["a numeric", { system: 1, code: "kg" }],
])("warns about a fixed unit with %s system", (_, valueCoding) => {
  const { flow } = dependent(
    {
      type: "quantity",
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unit",
          valueCoding,
        },
      ],
    },
    { operator: "exists", answerBoolean: true },
  );
  expect(itemRows(flow)[0]?.warnings).toEqual(["option-system"]);
  expect(flow.complete).toBe(false);
});

it.each([
  [{ value: 70, unit: "kg" }, ["no-system"]],
  [
    { value: 70, unit: "kg", system: "http://unitsofmeasure.org", code: "kg" },
    [],
  ],
])(
  "warns about a quantity without a coded unit on a question with coded units",
  (answerQuantity, warnings) => {
    const { flow } = dependent(
      {
        type: "quantity",
        extension: [
          {
            url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unit",
            valueCoding: { system: "http://unitsofmeasure.org", code: "kg" },
          },
        ],
      },
      { operator: "=", answerQuantity },
    );
    expect(conditionRows(flow)[0]?.condition.warnings).toEqual(warnings);
  },
);
