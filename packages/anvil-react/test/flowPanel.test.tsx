//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  flattenItems,
  type Questionnaire,
  type ValidationIssue,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { AnvilEditor } from "../src";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const system = "http://example.org/answers";
const yes = { valueCoding: { system, code: "y", display: "Yes" } };
const no = { valueCoding: { system, code: "n", display: "No" } };

const q: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  title: "Habits",
  item: [
    {
      linkId: "smoke",
      type: "choice",
      text: "Do you smoke?",
      answerOption: [yes, no],
    },
    {
      linkId: "details",
      type: "group",
      text: "Smoking details",
      enableWhen: [
        {
          question: "smoke",
          operator: "=",
          answerCoding: { system, code: "y" },
        },
      ],
      item: [
        { linkId: "packs", type: "integer", text: "Packs per day" },
        {
          linkId: "quit",
          type: "boolean",
          text: "Tried to quit?",
          enableBehavior: "any",
          enableWhen: [
            { question: "packs", operator: ">=", answerInteger: 1 },
            { question: "later", operator: "=", answerInteger: 3 },
          ],
        },
      ],
    },
    {
      linkId: "ghost",
      type: "string",
      text: "Ghost question",
      enableWhen: [{ question: "gone", operator: "=", answerString: "x" }],
    },
    { linkId: "later", type: "string", text: "Anything else?" },
  ],
};

const setup = () => {
  const errors = vi.spyOn(console, "error");
  const store = createEditorStore(q);
  const utils = render(<AnvilEditor store={store} />);
  fireEvent.click(utils.getByRole("button", { name: "Flow" }));
  const tree = () =>
    within(utils.getByRole("tree", { name: "Questionnaire flow" }));
  const uidOf = (linkId: string) =>
    flattenItems(store.getState().document.items).find(
      (item) => item.data.linkId === linkId,
    )?.uid;
  const row = (name: RegExp) => tree().getByRole("treeitem", { name });
  return { ...utils, store, tree, uidOf, row, errors };
};

it("localizes Flow statuses and keeps core and current host findings in their supplied text", () => {
  const store = createEditorStore(q);
  const hostMessage = "Règle du serveur : vérifier le type de réponse.";
  const hostStatus = "Règle du serveur : vérifier la référence.";
  const issues: ValidationIssue[] = [
    {
      code: "anvil.enableWhen.answer-type",
      severity: "error",
      path: "Questionnaire.item[1].item[1].enableWhen[1]",
      message: hostMessage,
    },
    {
      code: "anvil.enableWhen.unknown-question",
      severity: "error",
      path: "Questionnaire.item[2].enableWhen[0].question",
      message: hostStatus,
      source: "anvil.core",
    },
  ];
  const { getByRole } = render(
    <AnvilEditor
      store={store}
      uiLocale="de-CH"
      externalIssues={{ store, revision: store.getState().revision, issues }}
    />,
  );
  fireEvent.click(getByRole("button", { name: "Ablauf" }));
  const tree = within(getByRole("tree", { name: "Ablauf des Fragebogens" }));
  const notes = (name: RegExp) =>
    tree.getByRole("treeitem", { name }).querySelector(".anvil-flow-note");
  const coreMessage =
    "The condition on item 'quit' about question 'later' cannot be evaluated: its answer has a type that does not fit the question. Compare it with answerString.";
  expect(
    notes(/later = 3/)
      ?.getAttribute("title")
      ?.split("\n"),
  ).toEqual(["Verweist auf ein späteres Element", coreMessage, hostMessage]);
  expect(notes(/gone = /)?.getAttribute("title")).toContain(hostStatus);

  act(() => {
    store.updateRoot((draft) => {
      draft.title = "Changed";
    });
  });
  expect(notes(/later = 3/)?.getAttribute("title")).toContain(coreMessage);
  expect(notes(/later = 3/)?.getAttribute("title")).not.toContain(hostMessage);
  expect(notes(/gone = /)?.getAttribute("title")).not.toContain(hostStatus);
});

describe("flow panel", () => {
  it("shows why a branch is unreachable and an unsupported comparison", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "choice", type: "choice", answerOption: [yes] },
        {
          linkId: "blocked",
          type: "group",
          text: "Blocked group",
          enableWhen: [
            { question: "choice", operator: "=", answerCoding: { code: "n" } },
          ],
          item: [{ linkId: "child", type: "boolean", text: "Child question" }],
        },
        {
          linkId: "unanswered",
          type: "display",
          text: "Unanswered message",
          enableWhen: [
            { question: "child", operator: "exists", answerBoolean: false },
          ],
        },
        {
          linkId: "ordered",
          type: "display",
          enableWhen: [
            { question: "choice", operator: ">", answerCoding: { code: "y" } },
          ],
        },
      ],
    });
    const { getByRole } = render(<AnvilEditor store={store} uiLocale="de" />);
    fireEvent.click(getByRole("button", { name: "Ablauf" }));
    const tree = within(getByRole("tree", { name: "Ablauf des Fragebogens" }));
    expect(
      tree.getByRole("treeitem", { name: /Blocked group.*wird nie angezeigt/ }),
    ).toBeTruthy();
    expect(
      tree.getByRole("treeitem", {
        name: /Child question.*wird nie angezeigt/,
      }),
    ).toBeTruthy();
    const unanswered = tree.getByRole("treeitem", {
      name: /Unanswered message/,
    });
    expect(unanswered.getAttribute("aria-label")).not.toMatch(
      /wird nie angezeigt/,
    );
    expect(
      tree.getByRole("treeitem", { name: /child ist unbeantwortet/ }),
    ).toBeTruthy();
    expect(
      tree.getByRole("treeitem", {
        name: /its operator needs an order that its answer type does not have/,
      }),
    ).toBeTruthy();
  });

  it("distinguishes a dependency cycle from an incomplete condition", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "self",
          type: "boolean",
          text: "Self-dependent item",
          enableWhen: [
            { question: "self", operator: "exists", answerBoolean: true },
          ],
        },
        {
          linkId: "imported",
          type: "display",
          text: "Imported item",
          enableWhen: [{}],
        },
      ],
    } as unknown as Questionnaire);
    const { getByRole, getByText, queryByText } = render(
      <AnvilEditor store={store} />,
    );
    fireEvent.click(getByRole("button", { name: "Flow" }));
    const tree = within(getByRole("tree", { name: "Questionnaire flow" }));
    const self = tree.getByRole("treeitem", {
      name: /Self-dependent item.*dependency cycle/,
    });
    expect(within(self).getByText("Cycle")).toBeTruthy();
    fireEvent.click(self);
    expect(getByText("This item’s visibility depends on itself.")).toBeTruthy();
    expect(
      tree.getByRole("treeitem", { name: /Imported item.*Unevaluated/ }),
    ).toBeTruthy();
    expect(
      tree.getByRole("treeitem", { name: /\(no question\).*\(no operator\)/ }),
    ).toBeTruthy();

    const item = store
      .getState()
      .document.items.find(({ data }) => data.linkId === "self");
    expect(item).toBeDefined();
    if (!item) throw new Error("Missing self-dependent fixture item");
    act(() =>
      store.updateItem(item.uid, (draft) => {
        delete draft.enableWhen;
      }),
    );
    expect(
      tree.getByRole("treeitem", {
        name: /^Boolean, Self-dependent item, linkId self$/,
      }),
    ).toBeTruthy();
    expect(queryByText("This item’s visibility depends on itself.")).toBeNull();
  });

  it("lists every item and condition as a tree with a summary", () => {
    const { tree, getByRole, errors } = setup();
    expect(getByRole("tab", { name: "Flow" })).toHaveProperty(
      "ariaSelected",
      "true",
    );
    const rows = tree().getAllByRole("treeitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Choice, Do you smoke?, linkId smoke, 1 condition depends on it",
      "Group, Smoking details, linkId details",
      "when smoke = Yes (y)",
      "Integer, Packs per day, linkId packs, 1 condition depends on it",
      "Boolean, Tried to quit?, linkId quit",
      "when packs ≥ 1",
      "or later = 3, Refers to a later item, The condition on item 'quit' about question 'later' cannot be evaluated: its answer has a type that does not fit the question. Compare it with answerString.",
      "String, Ghost question, linkId ghost, Unevaluated",
      "when gone = “x”, No item has this linkId",
      "String, Anything else?, linkId later, 1 condition depends on it",
    ]);
    expect(rows.map((r) => r.getAttribute("aria-level"))).toEqual([
      "1",
      "1",
      "2",
      "2",
      "2",
      "3",
      "3",
      "1",
      "2",
      "1",
    ]);
    // The finding the status does not cover is visible, not only a tooltip.
    expect(rows[6]?.textContent).toBe(
      "orlater = 3Refers to a later item; The condition on item 'quit' about question 'later' cannot be evaluated: its answer has a type that does not fit the question. Compare it with answerString.",
    );
    const flowTree = getByRole("tree", { name: "Questionnaire flow" });
    const summary = document.getElementById(
      flowTree.getAttribute("aria-describedby") ?? "",
    );
    expect(summary?.textContent).toBe(
      "6 items, 4 conditions. 1 item with unresolved conditions. 1 condition cannot be evaluated. 1 condition refers to no item. 1 condition refers to a later item.",
    );
    expect(errors).not.toHaveBeenCalled();
  });

  it("draws an edge per condition and marks findings on it", () => {
    const { container, uidOf } = setup();
    const edges = [...container.querySelectorAll("[data-edge]")];
    const ghost = `${uidOf("ghost")}#0`;
    expect(edges.map((edge) => edge.getAttribute("data-edge"))).toEqual([
      `${uidOf("details")}#0`,
      `${uidOf("quit")}#0`,
      `${uidOf("quit")}#1`,
      ghost,
    ]);
    expect(edges[0]?.getAttribute("class")).not.toMatch(
      /anvil-flow-edge-(later|warning|error|missing)/,
    );
    // A later item: dashed, and the validation error gives the color.
    expect(edges[2]?.getAttribute("class")).toContain("anvil-flow-edge-later");
    expect(edges[2]?.getAttribute("class")).toContain("anvil-flow-edge-error");
    // The condition on the missing "gone" has a stub in the error color.
    expect(edges[3]?.getAttribute("class")).toContain(
      "anvil-flow-edge-missing",
    );
    expect(edges[3]?.getAttribute("class")).toContain("anvil-flow-edge-error");
  });

  it("renders imported values of the wrong type without failing", () => {
    const errors = vi.spyOn(console, "error");
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "c", type: "choice", text: 12, answerOption: "abc" },
        {
          linkId: { a: 1 },
          text: "Odd linkId",
          type: "string",
          enableWhen: [{ question: "c", operator: "=", answerCoding: null }],
        },
      ],
    } as unknown as Questionnaire);
    const { getByRole } = render(<AnvilEditor store={store} />);
    fireEvent.click(getByRole("button", { name: "Flow" }));
    const rows = within(
      getByRole("tree", { name: "Questionnaire flow" }),
    ).getAllByRole("treeitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Choice, linkId c, 1 condition depends on it",
      "String, Odd linkId, Unevaluated",
      "when c = (unreadable answer), Questionnaire.item[1].enableWhen[0].answerCoding must be an object",
    ]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("says that a condition's answer cannot be read instead of failing", () => {
    const errors = vi.spyOn(console, "error");
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        { linkId: "a", type: "string", text: "A" },
        {
          linkId: "b",
          type: "display",
          text: "B",
          enableWhen: [
            { question: "a", operator: "=", answerAttachment: { title: {} } },
          ],
        },
      ],
    } as unknown as Questionnaire);
    const { getByRole } = render(<AnvilEditor store={store} />);
    fireEvent.click(getByRole("button", { name: "Flow" }));
    const rows = within(
      getByRole("tree", { name: "Questionnaire flow" }),
    ).getAllByRole("treeitem");
    expect(rows.at(-1)?.textContent).toContain("a = (unreadable answer)");
    expect(errors).not.toHaveBeenCalled();
  });

  it("names the system of a compared code that only its system tells apart", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "a",
          type: "choice",
          answerOption: [
            { valueCoding: { system: "urn:a", code: "y", display: "Yes" } },
            { valueCoding: { system: "urn:b", code: "y", display: "Yes" } },
          ],
        },
        {
          linkId: "b",
          type: "display",
          enableWhen: [
            {
              question: "a",
              operator: "=",
              answerCoding: { system: "urn:b", code: "y" },
            },
          ],
        },
      ],
    });
    const { getByRole } = render(<AnvilEditor store={store} />);
    fireEvent.click(getByRole("button", { name: "Flow" }));
    const rows = within(
      getByRole("tree", { name: "Questionnaire flow" }),
    ).getAllByRole("treeitem");
    expect(rows.at(-1)?.getAttribute("aria-label")).toBe(
      "when a = Yes (y, urn:b)",
    );
  });

  it("selects the item of a clicked row and follows selections made elsewhere", () => {
    const { store, row, uidOf, getByRole, container } = setup();
    fireEvent.click(row(/Packs per day/));
    expect(store.getState().selection).toBe(uidOf("packs"));
    expect(
      within(getByRole("main", { name: "Properties" })).getByDisplayValue(
        "packs",
      ),
    ).toBeTruthy();
    expect(row(/Packs per day/).getAttribute("aria-selected")).toBe("true");
    expect(row(/Packs per day/).tabIndex).toBe(0);
    // Edges of the selected item stand out.
    const selected = [
      ...container.querySelectorAll("[data-edge].anvil-flow-edge-selected"),
    ].map((edge) => edge.getAttribute("data-edge"));
    expect(selected).toEqual([`${uidOf("quit")}#0`]);

    // A condition row selects the item that has the condition.
    fireEvent.click(row(/packs ≥ 1/));
    expect(store.getState().selection).toBe(uidOf("quit"));
    expect(row(/packs ≥ 1/).tabIndex).toBe(0);

    act(() => store.select(uidOf("later") ?? null));
    expect(row(/Anything else/).getAttribute("aria-selected")).toBe("true");
    expect(row(/Anything else/).tabIndex).toBe(0);
    expect(row(/packs ≥ 1/).tabIndex).toBe(-1);

    // Clicking a condition's question goes to that question.
    fireEvent.click(within(row(/smoke = Yes/)).getByText("smoke"));
    expect(store.getState().selection).toBe(uidOf("smoke"));
    // Without a question to go to, the click selects the item of the condition.
    fireEvent.click(within(row(/gone = /)).getByText("gone"));
    expect(store.getState().selection).toBe(uidOf("ghost"));
  });

  it("moves through the rows with the keyboard", () => {
    const { store, row, tree, uidOf } = setup();
    const first = row(/Do you smoke/);
    act(() => first.focus());
    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement ?? document.body, { key });
    const focused = () => document.activeElement?.textContent;

    press("ArrowDown");
    expect(store.getState().selection).toBe(uidOf("details"));
    expect(focused()).toContain("Smoking details");
    press("ArrowRight");
    expect(focused()).toBe("whensmoke = Yes (y)");
    expect(store.getState().selection).toBe(uidOf("details"));
    // Enter on a condition goes to the question it refers to.
    press("Enter");
    expect(store.getState().selection).toBe(uidOf("smoke"));
    expect(focused()).toContain("Do you smoke");
    press("End");
    expect(store.getState().selection).toBe(uidOf("later"));
    press("ArrowUp");
    expect(focused()).toContain("No item has this linkId");
    // The missing question has no row, so Enter stays.
    press("Enter");
    expect(store.getState().selection).toBe(uidOf("ghost"));
    press("ArrowLeft");
    expect(focused()).toContain("Ghost question");
    press("Home");
    expect(store.getState().selection).toBe(uidOf("smoke"));
    // ← on a nested item goes to its group.
    act(() => store.select(uidOf("packs") ?? null));
    expect(focused()).toContain("Packs per day");
    press("ArrowLeft");
    expect(store.getState().selection).toBe(uidOf("details"));
    expect(
      tree()
        .getAllByRole("treeitem")
        .filter((r) => r.tabIndex === 0),
    ).toHaveLength(1);
  });

  it("updates when the document changes and says when there are no items", () => {
    const { store, tree, uidOf, getByText } = setup();
    act(() => {
      store.updateItem(uidOf("ghost") ?? "", (item) => {
        item.enableWhen = [
          { question: "smoke", operator: "exists", answerBoolean: true },
        ];
      });
    });
    expect(tree().queryByText(/Never shown/)).toBeNull();
    act(() => store.load('{"resourceType":"Questionnaire","status":"draft"}'));
    expect(getByText("No items yet.")).toBeTruthy();
  });
});

it("shows the expression gate in the Flow tree", () => {
  const store = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "adult-only",
        type: "display",
        extension: [
          {
            url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
            valueExpression: { language: "text/fhirpath", expression: "false" },
          },
        ],
      },
    ],
  });
  const { getByRole, getByText } = render(<AnvilEditor store={store} />);
  fireEvent.click(getByRole("button", { name: "Flow" }));
  const flow = within(getByRole("tree", { name: "Questionnaire flow" }));
  const item = flow.getByRole("treeitem", { name: /enableWhenExpression/i });
  expect(
    within(item)
      .getByText("Expression")
      .classList.contains("anvil-flow-diagnostic"),
  ).toBe(true);
  fireEvent.click(item);
  expect(getByText("false", { selector: "code" })).toBeTruthy();
});

it("uses the independent UI locale for Preview controls and Flow diagnostics for an unresolved branch", () => {
  const questionnaire: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    language: "ar",
    title: "الفحص",
    item: [
      { linkId: "consent", type: "boolean", text: "الموافقة", required: true },
      {
        linkId: "gated",
        type: "group",
        text: "بوابة",
        extension: [
          {
            url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
            valueExpression: { language: "text/fhirpath", expression: "false" },
          },
        ],
        item: [{ linkId: "child", type: "string", text: "فرع" }],
      },
    ],
  };
  const source = JSON.stringify(questionnaire, null, 2);
  const store = createEditorStore(source);
  const { getByRole, getByText, queryByText } = render(
    <AnvilEditor store={store} uiLocale="de-CH" />,
  );
  fireEvent.click(getByRole("button", { name: "Vorschau" }));
  expect(getByRole("button", { name: "Antworten zurücksetzen" })).toBeTruthy();
  expect(getByRole("radio", { name: "Ja" })).toBeTruthy();
  expect(
    getByText("الموافقة", {
      selector: ".anvil-pv-form label",
    }).closest<HTMLElement>(".anvil-pv-form")?.dir,
  ).toBe("rtl");
  expect(queryByText("فرع", { selector: ".anvil-pv-form label" })).toBeNull();
  fireEvent.mouseDown(getByRole("tab", { name: "Ablauf" }));
  const flow = within(getByRole("tree", { name: "Ablauf des Fragebogens" }));
  expect(
    flow.getByRole("treeitem", { name: /بوابة.*Unausgewertet/ }),
  ).toBeTruthy();
  fireEvent.click(flow.getByRole("treeitem", { name: /فرع.*Unausgewertet/ }));
  expect(
    getByText("Ein übergeordnetes Element verwendet enableWhenExpression."),
  ).toBeTruthy();
  expect(store.text()).toBe(source);
});

it("marks conditions that read another repeat instance or compare with a coding without a system", () => {
  const store = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      {
        linkId: "medication",
        type: "group",
        repeats: true,
        item: [{ linkId: "taking", type: "choice", answerOption: [yes, no] }],
      },
      {
        linkId: "outside",
        type: "display",
        enableWhen: [
          { question: "taking", operator: "=", answerCoding: { code: "y" } },
        ],
      },
    ],
  });
  const { getByRole, getByText } = render(<AnvilEditor store={store} />);
  fireEvent.click(getByRole("button", { name: "Flow" }));
  expect(
    getByRole("treeitem", {
      name: /^when taking = y, Can read another instance of a repeating item, Matches only a coding or unit without a system/,
    }).querySelector(".anvil-sev-warning"),
  ).toBeTruthy();
  expect(
    getByText(
      /1 condition can read another instance of a repeating item\. 1 condition compares with a coding or unit without a system\./,
    ),
  ).toBeTruthy();
});
