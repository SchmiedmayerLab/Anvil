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
  ITEM_CONTROL_SYSTEM,
  STANDARD_EXTENSIONS,
  walkItems,
  type Questionnaire,
  type QuestionnaireEnableWhen,
  type QuestionnaireItem,
} from "@schmiedmayerlab/anvil-core";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import {
  AnvilEditor,
  corePlugin,
  DefaultControl,
  definePlugin,
  type Plugin,
} from "../src";
import { defined } from "../src/assert";
import { at, query } from "./helpers";

afterEach(cleanup);

const CORE_ONLY = [corePlugin];

/** Opens the preview of a questionnaire made of `items`, with `plugins` only unless `standard` is set. */
const preview = (
  items: QuestionnaireItem[],
  {
    standard = false,
    plugins = CORE_ONLY,
    extra = {},
  }: {
    standard?: boolean;
    plugins?: readonly Plugin[];
    extra?: Partial<Questionnaire>;
  } = {},
) => {
  const store = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
    ...extra,
    item: items,
  } satisfies Questionnaire);
  const utils = render(
    standard ?
      <AnvilEditor store={store} />
    : <AnvilEditor store={store} plugins={plugins} />,
  );
  fireEvent.click(utils.getByRole("button", { name: "Preview" }));
  const root = () =>
    defined(
      utils.container.querySelector<HTMLElement>(".anvil-preview"),
      "the preview",
    );
  const uid = (linkId: string) => {
    let found: string | undefined;
    walkItems(store.getState().document.items, (i) => {
      if (i.data.linkId === linkId) found = i.uid;
      return undefined;
    });
    return defined(found, `the uid of ${linkId}`);
  };
  const item = (linkId: string) =>
    query(root(), `.anvil-pv-item[data-uid="${uid(linkId)}"]`) as HTMLElement;
  const shown = (linkId: string) =>
    root().querySelector(`.anvil-pv-item[data-uid="${uid(linkId)}"]`) !== null;
  const input = (linkId: string, selector = "input") =>
    query(item(linkId), selector) as HTMLInputElement;
  const change = (element: Element, value: string) =>
    fireEvent.change(element, { target: { value } });
  return { ...utils, store, root, uid, item, shown, input, change };
};

/** A display item shown only while `question` meets `condition`. */
const shownWhen = (
  linkId: string,
  condition: QuestionnaireEnableWhen,
): QuestionnaireItem => ({
  linkId,
  type: "display",
  text: `Shown for ${condition.question}`,
  enableWhen: [condition],
});

const itemControl = (code: string) => ({
  url: STANDARD_EXTENSIONS.itemControl,
  valueCodeableConcept: { coding: [{ system: ITEM_CONTROL_SYSTEM, code }] },
});

const labels = (container: HTMLElement) =>
  [...container.querySelectorAll(".anvil-pv-option span")].map(
    (s) => s.textContent,
  );

const checked = (container: HTMLElement) =>
  [
    ...container.querySelectorAll<HTMLInputElement>(".anvil-pv-option input"),
  ].map((i) => i.checked);

describe("preview layout", () => {
  it("renders groups, display items, required markers and child questions", () => {
    const { root, item, store, uid } = preview(
      [
        {
          linkId: "g",
          type: "group",
          prefix: "1.",
          text: "Outer",
          item: [
            {
              linkId: "inner",
              type: "group",
              text: "Inner",
              item: [{ linkId: "name", type: "string", required: true }],
            },
          ],
        },
        { linkId: "note", type: "display", text: "Read this" },
        {
          linkId: "parent",
          type: "string",
          text: "Parent",
          item: [{ linkId: "child", type: "string", text: "Child" }],
        },
      ],
      { extra: { title: "Check-in" } },
    );
    expect(query(root(), ".anvil-pv-title").textContent).toBe("Check-in");
    expect(query(item("g"), "legend").className).toBe("anvil-pv-heading");
    expect(query(item("g"), "legend").textContent).toBe("1. Outer");
    expect(query(item("inner"), "legend").className).toBe(
      "anvil-pv-subheading",
    );
    // Without text, the linkId stands in for the label.
    const name = query(item("name"), "label");
    expect(name.textContent).toBe("name *");
    expect(within(item("name")).getByLabelText("required")).toBeTruthy();
    expect(query(item("parent"), "label").textContent).toBe("Parent");
    expect(
      query(item("parent"), ".anvil-pv-children").contains(item("child")),
    ).toBe(true);
    expect(item("child").querySelector(".anvil-pv-children")).toBeNull();

    // Clicking a label, legend or display text selects the item in the editor.
    fireEvent.click(query(item("note"), ".anvil-pv-display"));
    expect(store.getState().selection).toBe(uid("note"));
    fireEvent.click(query(item("g"), "legend"));
    expect(store.getState().selection).toBe(uid("g"));
    fireEvent.click(name);
    expect(store.getState().selection).toBe(uid("name"));
  });

  it("asks for items when the questionnaire is empty", () => {
    const { root } = preview([]);
    expect(root().textContent).toContain("Add items to see them here.");
    expect(root().querySelector(".anvil-pv-title")).toBeNull();
  });

  it("does not submit the form", () => {
    const { root } = preview([{ linkId: "a", type: "string" }]);
    expect(fireEvent.submit(query(root(), "form"))).toBe(false);
  });

  it("shows hidden items on request and resets answers", () => {
    const { root, shown, item, input } = preview([
      {
        linkId: "a",
        type: "boolean",
        text: "A",
        initial: [{ valueBoolean: false }],
      },
      {
        linkId: "b",
        type: "string",
        text: "B",
        enableWhen: [{ question: "a", operator: "=", answerBoolean: true }],
      },
    ]);
    expect(shown("b")).toBe(false);
    const toggle = within(root()).getByLabelText("Show hidden by conditions");
    fireEvent.click(toggle);
    expect(item("b").className).toContain("anvil-pv-disabled");
    expect(input("b").disabled).toBe(true);
    expect(item("a").className).not.toContain("anvil-pv-disabled");

    fireEvent.click(within(item("a")).getByLabelText("Yes"));
    expect(item("b").className).not.toContain("anvil-pv-disabled");
    expect(input("b").disabled).toBe(false);

    fireEvent.click(
      within(root()).getByRole("button", { name: "Reset answers" }),
    );
    expect(
      within(item("a")).getByLabelText<HTMLInputElement>("No").checked,
    ).toBe(true);
    expect(item("b").className).toContain("anvil-pv-disabled");

    fireEvent.click(toggle);
    expect(shown("b")).toBe(false);
  });

  it("draws nothing for groups and display items in the default control", () => {
    const everywhere = definePlugin({
      id: "default-everywhere",
      previewRenderers: [
        { id: "default", matches: () => true, component: DefaultControl },
      ],
    });
    const { item } = preview(
      [
        {
          linkId: "g",
          type: "group",
          text: "Group",
          item: [{ linkId: "b", type: "boolean", text: "B" }],
        },
        { linkId: "d", type: "display", text: "Note" },
      ],
      { plugins: [corePlugin, everywhere] },
    );
    expect([...item("g").children].map((c) => c.tagName)).toEqual([
      "LEGEND",
      "DIV",
    ]);
    expect(at([...item("g").children], 1)).toBe(item("b"));
    expect([...item("d").children].map((c) => c.tagName)).toEqual(["P"]);
    expect(within(item("b")).getAllByRole("radio")).toHaveLength(2);
  });
});

describe("preview conditions", () => {
  it("starts with initial answers of items that have a linkId", () => {
    const { input } = preview([
      { linkId: "a", type: "string", initial: [{ valueString: "hello" }] },
      { linkId: "", type: "integer", initial: [{ valueInteger: 3 }] },
      { linkId: "c", type: "integer" },
    ]);
    expect(input("a").value).toBe("hello");
    expect(input("c").value).toBe("");
  });

  it("evaluates comparisons and exists checks on answers", () => {
    const { shown, input, change } = preview([
      { linkId: "w", type: "quantity", text: "Weight" },
      shownWhen("heavy", {
        question: "w",
        operator: ">",
        answerQuantity: { value: 80 },
      }),
      { linkId: "s", type: "string", text: "Word" },
      shownWhen("early", { question: "s", operator: "<", answerString: "m" }),
      shownWhen("exact", { question: "s", operator: ">=", answerString: "m" }),
      shownWhen("answered", { question: "s", operator: "exists" }),
      { linkId: "n", type: "integer", text: "Number" },
      shownWhen("mixed", { question: "n", operator: ">", answerDecimal: 1 }),
      {
        linkId: "either",
        type: "display",
        text: "Either",
        enableBehavior: "any",
        enableWhen: [
          { question: "n", operator: "<=", answerInteger: 2 },
          { question: "s", operator: "=", answerString: "z" },
        ],
      },
    ]);
    expect(shown("answered")).toBe(false);
    expect(shown("either")).toBe(false);

    change(input("w"), "90");
    expect(shown("heavy")).toBe(true);
    change(input("w"), "70");
    expect(shown("heavy")).toBe(false);

    change(input("s"), "a");
    expect([shown("early"), shown("exact"), shown("answered")]).toEqual([
      true,
      false,
      true,
    ]);
    change(input("s"), "m");
    expect([shown("early"), shown("exact")]).toEqual([false, true]);
    change(input("s"), "z");
    expect([shown("early"), shown("exact"), shown("either")]).toEqual([
      false,
      true,
      true,
    ]);

    // An Integer answer never satisfies a Decimal condition.
    change(input("n"), "5");
    expect(shown("mixed")).toBe(false);
    change(input("s"), "");
    expect(shown("either")).toBe(false);
    change(input("n"), "1");
    expect(shown("either")).toBe(true);
  });

  it("cannot compare values of different kinds", () => {
    const quantity = new Map([
      ["q", [{ type: "Quantity", value: { value: 3 } }]],
    ]);
    expect(
      evaluateCondition(
        { question: "q", operator: ">", answerQuantity: { unit: "kg" } },
        quantity,
      ),
    ).toBe(false);
    const malformed = new Map([["q", [{ type: "Quantity", value: 3 }]]]);
    expect(
      evaluateCondition(
        { question: "q", operator: "<", answerQuantity: { value: 5 } },
        malformed,
      ),
    ).toBe(false);
    const text = new Map([["d", [{ type: "Date", value: 20260101 }]]]);
    expect(
      evaluateCondition(
        { question: "d", operator: ">", answerDate: "2025-01-01" },
        text,
      ),
    ).toBe(false);
  });
});

describe("preview choice controls", () => {
  it("lists option labels and selects one option at a time", () => {
    const { item, shown } = preview([
      {
        linkId: "c",
        type: "choice",
        answerOption: [
          { valueCoding: { code: "r", display: "Red" } },
          { valueCoding: { code: "b" } },
          { valueCoding: {} },
          { valueInteger: 5 },
          { valueString: "" },
        ],
      },
      shownWhen("red", {
        question: "c",
        operator: "=",
        answerCoding: { code: "r" },
      }),
    ]);
    expect(labels(item("c"))).toEqual([
      "Red",
      "b",
      "Option 3",
      "5",
      "Option 5",
    ]);
    expect(query(item("c"), ".anvil-pv-options").getAttribute("role")).toBe(
      "radiogroup",
    );
    fireEvent.click(within(item("c")).getByLabelText("Red"));
    expect(shown("red")).toBe(true);
    fireEvent.click(within(item("c")).getByLabelText("5"));
    expect(checked(item("c"))).toEqual([false, false, false, true, false]);
    expect(shown("red")).toBe(false);
  });

  it("toggles several options of a repeating choice", () => {
    const { item } = preview([
      {
        linkId: "c",
        type: "choice",
        repeats: true,
        answerOption: [{ valueString: "x" }, { valueString: "y" }],
      },
    ]);
    expect(query(item("c"), ".anvil-pv-options").getAttribute("role")).toBe(
      "group",
    );
    fireEvent.click(within(item("c")).getByLabelText("x"));
    fireEvent.click(within(item("c")).getByLabelText("y"));
    expect(checked(item("c"))).toEqual([true, true]);
    fireEvent.click(within(item("c")).getByLabelText("x"));
    expect(checked(item("c"))).toEqual([false, true]);
  });

  it("offers answer options of non-choice items", () => {
    const { item } = preview([
      {
        linkId: "n",
        type: "integer",
        answerOption: [{ valueInteger: 1 }, { valueInteger: 2 }],
      },
    ]);
    expect(labels(item("n"))).toEqual(["1", "2"]);
  });

  it("explains a choice without options", () => {
    const { item } = preview(
      [
        { linkId: "none", type: "choice" },
        { linkId: "empty", type: "choice", answerValueSet: "#empty" },
        {
          linkId: "external",
          type: "choice",
          answerValueSet: "http://example.org/vs",
        },
      ],
      {
        extra: {
          contained: [
            { resourceType: "ValueSet", id: "empty", status: "active" },
          ],
        },
      },
    );
    expect(query(item("none"), ".anvil-pv-note").textContent).toBe(
      "No answer options yet.",
    );
    expect(query(item("empty"), ".anvil-pv-note").textContent).toBe(
      "The value set #empty has no codes yet.",
    );
    expect(query(item("external"), ".anvil-pv-note").textContent).toBe(
      "Answers come from http://example.org/vs (not expanded in the preview).",
    );
  });

  it("combines options with a free answer in an open choice", () => {
    const { item, input, change } = preview([
      {
        linkId: "o",
        type: "open-choice",
        answerOption: [{ valueString: "a" }, { valueString: "b" }],
      },
      {
        linkId: "m",
        type: "open-choice",
        repeats: true,
        answerOption: [{ valueString: "a" }, { valueString: "b" }],
      },
    ]);
    const other = (linkId: string) => input(linkId, ".anvil-pv-other");
    expect(other("o").value).toBe("");
    fireEvent.click(within(item("o")).getByLabelText("a"));
    change(other("o"), "c");
    // A single answer: the free text replaces the option.
    expect(other("o").value).toBe("c");
    expect(checked(item("o"))).toEqual([false, false]);
    change(other("o"), "");
    expect(other("o").value).toBe("");

    fireEvent.click(within(item("m")).getByLabelText("b"));
    change(other("m"), "d");
    expect(other("m").value).toBe("d");
    expect(checked(item("m"))).toEqual([false, true]);
    change(other("m"), "");
    expect(checked(item("m"))).toEqual([false, true]);
  });

  it("uses check boxes in a row for a single choice with the check-box control", () => {
    const { item } = preview(
      [
        {
          linkId: "c",
          type: "choice",
          extension: [
            itemControl("check-box"),
            {
              url: STANDARD_EXTENSIONS.choiceOrientation,
              valueCode: "horizontal",
            },
          ],
          answerOption: [{ valueString: "x" }, { valueString: "y" }],
        },
      ],
      { standard: true },
    );
    const options = query(item("c"), ".anvil-pv-options");
    expect(options.className).toContain("anvil-pv-horizontal");
    expect(options.getAttribute("role")).toBe("group");
    fireEvent.click(within(item("c")).getByLabelText("x"));
    expect(checked(item("c"))).toEqual([true, false]);
    fireEvent.click(within(item("c")).getByLabelText("x"));
    expect(checked(item("c"))).toEqual([false, false]);
  });

  it("picks a single answer from a drop-down or free text, one at a time", () => {
    const { input, change } = preview(
      [
        {
          linkId: "c",
          type: "open-choice",
          extension: [itemControl("drop-down")],
          answerOption: [{ valueString: "x" }, { valueString: "y" }],
        },
      ],
      { standard: true },
    );
    const select = input("c", "select") as unknown as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "Select…",
      "x",
      "y",
    ]);
    change(input("c", ".anvil-pv-other"), "z");
    // A single-answer item keeps one answer, so the option replaces the free text.
    change(select, "1");
    expect(select.value).toBe("1");
    expect(input("c", ".anvil-pv-other").value).toBe("");
    change(input("c", ".anvil-pv-other"), "w");
    expect(select.value).toBe("");
    change(select, "");
    expect(select.value).toBe("");
    expect(input("c", ".anvil-pv-other").value).toBe("w");
  });

  it("picks several answers from a multi-select drop-down", () => {
    const { input } = preview(
      [
        {
          linkId: "c",
          type: "choice",
          repeats: true,
          extension: [itemControl("drop-down")],
          answerOption: [
            { valueString: "x" },
            { valueString: "y" },
            { valueString: "z" },
          ],
        },
      ],
      { standard: true },
    );
    const select = input("c", "select") as unknown as HTMLSelectElement;
    expect(select.multiple).toBe(true);
    at([...select.options], 0).selected = true;
    at([...select.options], 2).selected = true;
    fireEvent.change(select);
    expect([...select.selectedOptions].map((o) => o.textContent)).toEqual([
      "x",
      "z",
    ]);
  });

  it("selects an option by typing its label", () => {
    const { item, input, change, shown } = preview(
      [
        {
          linkId: "c",
          type: "choice",
          extension: [itemControl("autocomplete")],
          answerOption: [
            { valueString: "apple", initialSelected: true },
            { valueString: "pear" },
          ],
        },
        shownWhen("pear", {
          question: "c",
          operator: "=",
          answerString: "pear",
        }),
      ],
      { standard: true },
    );
    expect(input("c").value).toBe("apple");
    expect(
      [...item("c").querySelectorAll("datalist option")].map((o) =>
        o.getAttribute("value"),
      ),
    ).toEqual(["apple", "pear"]);
    change(input("c"), "pe");
    expect(shown("pear")).toBe(false);
    change(input("c"), "pear");
    expect(shown("pear")).toBe(true);
  });
});

describe("preview inputs", () => {
  it("records and clears simple answers of every type", () => {
    const { input, change } = preview([
      { linkId: "integer", type: "integer" },
      { linkId: "decimal", type: "decimal" },
      { linkId: "date", type: "date" },
      {
        linkId: "dateTime",
        type: "dateTime",
        initial: [{ valueDateTime: "2026-01-02T03:04:05Z" }],
      },
      { linkId: "time", type: "time" },
      { linkId: "text", type: "text", maxLength: 20 },
      { linkId: "url", type: "url" },
      { linkId: "reference", type: "reference" },
      { linkId: "string", type: "string" },
    ]);
    expect(input("integer").step).toBe("1");
    expect(input("decimal").step).toBe("any");
    expect(input("dateTime").value).toBe("2026-01-02T03:04");
    expect(input("text", "textarea").maxLength).toBe(20);
    const cases: Array<[string, string, string?]> = [
      ["integer", "4"],
      ["decimal", "2.5"],
      ["date", "2026-03-04"],
      ["dateTime", "2026-03-04T05:06"],
      ["time", "10:11:12"],
      ["text", "long answer", "textarea"],
      ["url", "https://example.org"],
      ["reference", "Patient/1"],
      ["string", "short"],
    ];
    for (const [linkId, value, selector] of cases) {
      change(input(linkId, selector), value);
      expect(input(linkId, selector).value).toBe(value);
      change(input(linkId, selector), "");
      expect(input(linkId, selector).value).toBe("");
    }
  });

  it("records an attached file", () => {
    const { input, shown } = preview([
      { linkId: "file", type: "attachment" },
      shownWhen("attached", {
        question: "file",
        operator: "exists",
        answerBoolean: true,
      }),
    ]);
    expect(shown("attached")).toBe(false);
    fireEvent.change(input("file"), {
      target: { files: [new File(["x"], "scan.txt", { type: "text/plain" })] },
    });
    expect(shown("attached")).toBe(true);
    fireEvent.change(input("file"), { target: { files: [] } });
    expect(shown("attached")).toBe(false);
  });

  it("records a quantity value and unit", () => {
    const { item, change, shown } = preview([
      { linkId: "q", type: "quantity" },
      shownWhen("kg", {
        question: "q",
        operator: "=",
        answerQuantity: { value: 3, unit: "kg" },
      }),
    ]);
    const value = () =>
      query(item("q"), "input[type=number]") as HTMLInputElement;
    const unit = () =>
      within(item("q")).getByLabelText<HTMLInputElement>("Unit");
    expect([value().value, unit().value]).toEqual(["", ""]);
    change(unit(), "kg");
    change(value(), "3");
    expect([value().value, unit().value]).toEqual(["3", "kg"]);
    expect(shown("kg")).toBe(true);
    change(unit(), "");
    expect(unit().value).toBe("");
    expect(shown("kg")).toBe(false);
    change(value(), "");
    expect(value().value).toBe("");
  });

  it("answers, changes and clears a yes / no question", () => {
    const { item } = preview([{ linkId: "b", type: "boolean" }]);
    const radio = (label: string) =>
      within(item("b")).getByLabelText<HTMLInputElement>(label);
    expect(
      within(item("b")).queryByRole("button", { name: "Clear" }),
    ).toBeNull();
    fireEvent.click(radio("Yes"));
    expect([radio("Yes").checked, radio("No").checked]).toEqual([true, false]);
    fireEvent.click(radio("No"));
    expect([radio("Yes").checked, radio("No").checked]).toEqual([false, true]);
    fireEvent.click(within(item("b")).getByRole("button", { name: "Clear" }));
    expect([radio("Yes").checked, radio("No").checked]).toEqual([false, false]);
  });

  it("adds, edits and removes answers of a repeating question", () => {
    const { item, change } = preview([
      { linkId: "r", type: "string", repeats: true },
    ]);
    const rows = () => [
      ...item("r").querySelectorAll<HTMLInputElement>(".anvil-pv-repeat input"),
    ];
    expect(rows().map((r) => r.value)).toEqual([""]);
    change(at(rows(), 0), "one");
    change(at(rows(), 1), "two");
    change(at(rows(), 2), "three");
    expect(rows().map((r) => r.value)).toEqual(["one", "two", "three", ""]);
    change(at(rows(), 1), "");
    expect(rows().map((r) => r.value)).toEqual(["one", "three", ""]);
    fireEvent.click(
      at(
        within(item("r")).getAllByRole("button", { name: "Remove answer" }),
        0,
      ),
    );
    expect(rows().map((r) => r.value)).toEqual(["three", ""]);
  });
});
