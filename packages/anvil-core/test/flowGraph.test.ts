//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  type FlowItemRow,
  layoutFlow,
  walkItems,
} from "../src";
import graphs from "./fixtures/questionnaire-graphs.json";

interface GraphEdge {
  kind: string;
  from: string;
  to: string;
  condition?: {
    index?: number;
    question?: string;
    operator?: string;
    answer?: unknown;
  };
}
interface Graph {
  complete: boolean;
  nodes?: Array<{ path: string; parent?: string; enableBehavior?: string }>;
  edges?: GraphEdge[];
  diagnostics?: Array<{ rule: string; path: string }>;
}

/** Findings about the items themselves, which validation reports instead of Flow. */
const OUTSIDE_FLOW = new Set([
  "link-id-unique",
  "link-id-missing",
  "item-type",
]);
/** Findings that Flow shows as a condition or a combination that cannot be evaluated. */
const UNEVALUATED = new Set([
  "enable-when-type",
  "enable-when-operator-type",
  "enable-when-operator",
  "enable-when-answer",
  "enable-behavior-required",
  "enable-when-expression-conflict",
]);

const edgeName = ({ kind, from, to }: GraphEdge) => `${kind} ${from} ${to}`;
const byName = (left: GraphEdge, right: GraphEdge) =>
  edgeName(left).localeCompare(edgeName(right));

/** The rows of Flow under the FHIRPaths that the shared graphs use. */
const flowGraph = (questionnaire: unknown) => {
  const { document } = createEditorStore(
    JSON.stringify(questionnaire),
  ).getState();
  const paths = new Map<string, string>();
  walkItems(document.items, (item, _parent, position) => {
    paths.set(
      item.uid,
      ["Questionnaire", ...position.map((index) => `item[${index}]`)].join("."),
    );
    return undefined;
  });
  const pathOf = (uid: string) => paths.get(uid) ?? "";
  const flow = layoutFlow(document);
  const items = flow.rows.filter(
    (row): row is FlowItemRow => row.kind === "item",
  );
  const conditions = flow.rows.flatMap((row) =>
    row.kind === "condition" ?
      [
        {
          ...row.condition,
          item: pathOf(row.uid),
          path: `${pathOf(row.uid)}.enableWhen[${row.condition.index}]`,
        },
      ]
    : [],
  );
  const edges: GraphEdge[] = [];
  const previous = new Map<string | null, FlowItemRow>();
  for (const row of items) {
    const to = pathOf(row.item.uid);
    const before = previous.get(row.parentUid);
    if (row.parentUid !== null)
      edges.push({ kind: "containment", from: pathOf(row.parentUid), to });
    if (before)
      edges.push({ kind: "order", from: pathOf(before.item.uid), to });
    previous.set(row.parentUid, row);
  }
  for (const { item, sourceUid, index, question, operator } of conditions)
    if (sourceUid)
      edges.push({
        kind: "dependency",
        from: pathOf(sourceUid),
        to: item,
        condition: { index, question, operator },
      });
  return { flow, items, conditions, edges, pathOf };
};

describe.each(
  graphs as Array<{ name: string; questionnaire: unknown; graph: Graph }>,
)("shared questionnaire graph $name", ({ questionnaire, graph }) => {
  const { flow, items, conditions, edges, pathOf } = flowGraph(questionnaire);
  const findings = (graph.diagnostics ?? []).filter(
    ({ rule }) => !OUTSIDE_FLOW.has(rule),
  );
  const pathsOf = (rule: string) =>
    findings.filter((finding) => finding.rule === rule).map(({ path }) => path);

  it("has the same items and edges", () => {
    if (graph.nodes)
      expect(
        items.map((row) => ({
          path: pathOf(row.item.uid),
          parent: row.parentUid === null ? undefined : pathOf(row.parentUid),
        })),
      ).toEqual(graph.nodes.map(({ path, parent }) => ({ path, parent })));
    if (graph.edges)
      // The shared graphs list only some members of a condition, and Flow formats its answer.
      expect(edges.toSorted(byName)).toMatchObject(
        graph.edges
          .map((edge) => {
            if (!edge.condition) return edge;
            const { index, question, operator } = edge.condition;
            const listed = { index, question, operator };
            return {
              ...edge,
              condition: Object.fromEntries(
                Object.entries(listed).filter(
                  ([, value]) => value !== undefined,
                ),
              ),
            };
          })
          .toSorted(byName),
      );
  });

  it("marks the same conditions", () => {
    expect(
      conditions
        .filter(({ status }) => status === "missing" || status === "ambiguous")
        .map(({ path }) => `${path}.question`),
    ).toEqual(pathsOf("enable-when-question"));
    expect(
      conditions
        .filter(({ status }) => status === "not-a-question")
        .map(({ path }) => `${path}.question`),
    ).toEqual(pathsOf("enable-when-not-answerable"));
    expect(
      conditions
        .filter(({ warnings }) => warnings.includes("other-instance"))
        .map(({ path }) => `${path}.question`),
    ).toEqual(pathsOf("repeat-context"));
    expect(
      conditions
        .filter(({ warnings }) => warnings.includes("no-system"))
        .map(({ path }) => `${path}.answerCoding`),
    ).toEqual(
      pathsOf("coding-system").filter((path) => path.includes("enableWhen")),
    );
  });

  it("leaves the same items open", () => {
    const rowOf = (path: string) =>
      items
        .filter((row) => `${path}.`.startsWith(`${pathOf(row.item.uid)}.`))
        .toSorted((a, b) => b.depth - a.depth)[0];
    for (const { rule, path } of findings) {
      if (UNEVALUATED.has(rule))
        expect(rowOf(path)?.unresolved, `${rule} ${path}`).toBe(true);
      if (rule === "dependency-cycle")
        expect(rowOf(path)?.cyclic, path).toBe(true);
    }
    expect(items.some((row) => row.cyclic)).toBe(
      pathsOf("dependency-cycle").length > 0,
    );
    expect(flow.complete).toBe(graph.complete);
  });
});
