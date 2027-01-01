//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  findItem,
  ITEM_CONTROL_SYSTEM,
  STANDARD_EXTENSIONS,
  UCUM_SYSTEM,
  UNIT_OPTION_URL,
  UNIT_URL,
  UNIT_VALUE_SET_URL,
  walkItems,
  type Questionnaire,
  type QuestionnaireEnableWhen,
  type QuestionnaireItem,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import {
  AnvilEditor,
  corePlugin,
  DefaultControl,
  definePlugin,
  optionEntries,
  type Plugin,
  type PreviewResultContext,
} from "../src";
import { defined } from "../src/assert";
import { uiText } from "../src/ui/locale";
import { at, isChecked, query } from "./helpers";

afterEach(cleanup);

const CORE_ONLY = [corePlugin];

it("provides the host with exact draft text and current synthetic answers", () => {
  const store = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
    language: "en-US",
    item: [{ type: "string", linkId: "note", text: "Note" }],
  });
  const renderPreviewResult = vi.fn((_context: PreviewResultContext) => (
    <p>Host preview result</p>
  ));
  const { getByRole, getByText, container } = render(
    <AnvilEditor store={store} renderPreviewResult={renderPreviewResult} />,
  );
  expect(renderPreviewResult).not.toHaveBeenCalled();
  fireEvent.click(getByRole("button", { name: "Preview" }));
  expect(getByText("Host preview result")).toBeTruthy();
  const panel = within(query(container, ".anvil-preview") as HTMLElement);
  fireEvent.change(panel.getByRole("textbox", { name: "Note" }), {
    target: { value: "Synthetic answer" },
  });
  expect(renderPreviewResult).toHaveBeenLastCalledWith({
    questionnaire: store.text(),
    revision: store.getState().revision,
    language: "en-US",
    items: [{ linkId: "note", answer: [{ valueString: "Synthetic answer" }] }],
  });
  fireEvent.click(panel.getByRole("button", { name: "Reset answers" }));
  expect(renderPreviewResult).toHaveBeenLastCalledWith(
    expect.objectContaining({ items: [] }),
  );

  fireEvent.change(panel.getByRole("textbox", { name: "Note" }), {
    target: { value: "Previous session answer" },
  });
  const document = store.getState().document;
  renderPreviewResult.mockClear();
  act(() => {
    store.load({
      ...document,
      root: { ...document.root, title: "Reloaded questionnaire" },
    });
  });
  expect(renderPreviewResult).toHaveBeenCalled();
  for (const [context] of renderPreviewResult.mock.calls)
    expect(context).toEqual({
      questionnaire: store.text(),
      revision: store.getState().revision,
      language: "en-US",
      items: [],
    });
});

it("reuses the host result context while the revision and answers stay unchanged", () => {
  const store = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
    item: [{ type: "string", linkId: "note", text: "Note" }],
  });
  const text = vi.spyOn(store, "text");
  const renderPreviewResult = vi.fn((_context: PreviewResultContext) => null);
  const { getByRole, container } = render(
    <AnvilEditor store={store} renderPreviewResult={renderPreviewResult} />,
  );
  fireEvent.click(getByRole("button", { name: "Preview" }));
  const panel = within(query(container, ".anvil-preview") as HTMLElement);
  fireEvent.change(panel.getByRole("textbox", { name: "Note" }), {
    target: { value: "Synthetic answer" },
  });
  const before = renderPreviewResult.mock.lastCall?.[0];
  const reads = text.mock.calls.length;
  fireEvent.click(
    panel.getByRole("checkbox", { name: "Show hidden by conditions" }),
  );
  const after = renderPreviewResult.mock.lastCall?.[0];
  expect(renderPreviewResult.mock.calls.length).toBeGreaterThan(1);
  expect(after).not.toBe(undefined);
  expect(after?.items).toBe(before?.items);
  expect(after?.questionnaire).toBe(before?.questionnaire);
  expect(text.mock.calls.length).toBe(reads);
  act(() => {
    store.updateRoot((draft) => {
      draft.title = "Changed";
    });
  });
  expect(text.mock.calls.length).toBeGreaterThan(reads);
});

/** Opens the preview of a questionnaire made of `items`, with `plugins` only unless `standard` is set. */
const preview = (
  items: QuestionnaireItem[],
  {
    standard = false,
    plugins = CORE_ONLY,
    extra = {},
    uiLocale = "en",
  }: {
    standard?: boolean;
    plugins?: readonly Plugin[];
    extra?: Partial<Questionnaire>;
    uiLocale?: string;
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
      <AnvilEditor store={store} uiLocale={uiLocale} />
    : <AnvilEditor store={store} plugins={plugins} uiLocale={uiLocale} />,
  );
  fireEvent.click(
    utils.getByRole("button", { name: uiText(uiLocale).t("preview") }),
  );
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

/** A translation of a text into `tl`. */
const TL = {
  url: "http://hl7.org/fhir/StructureDefinition/translation",
  extension: [
    { url: "lang", valueCode: "tl" },
    { url: "content", valueString: "Kumusta" },
  ],
};

const labels = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-slot=side-label] > div")].map(
    (s) => s.textContent,
  );

const checked = (container: HTMLElement) =>
  [...container.querySelectorAll("[role=radio], [role=checkbox]")].map(
    isChecked,
  );

describe("preview layout", () => {
  it("renders groups, display items, required markers and child questions", () => {
    const { root, item, store, uid, change, input, shown } = preview(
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
    // As in Grove, a child question appears once its parent question has an answer.
    expect(shown("child")).toBe(false);
    change(input("parent"), "Answer");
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

  it("renders no form, so Radix adds no hidden inputs to radio buttons", () => {
    const { root } = preview([{ linkId: "a", type: "boolean" }]);
    expect(root().querySelector("form")).toBeNull();
    expect(root().querySelector('input[type="radio"]')).toBeNull();
    expect(root().querySelectorAll('[role="radio"]')).toHaveLength(2);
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
    expect(isChecked(within(item("a")).getByLabelText("No"))).toBe(true);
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
      {
        linkId: "w",
        type: "quantity",
        text: "Weight",
        extension: [
          {
            url: UNIT_OPTION_URL,
            valueCoding: { system: UCUM_SYSTEM, code: "kg" },
          },
        ],
      },
      shownWhen("heavy", {
        question: "w",
        operator: ">",
        answerQuantity: { value: 80, system: UCUM_SYSTEM, code: "kg" },
      }),
      { linkId: "s", type: "string", text: "Word" },
      shownWhen("early", { question: "s", operator: "<", answerString: "m" }),
      shownWhen("exact", { question: "s", operator: ">=", answerString: "m" }),
      shownWhen("answered", {
        question: "s",
        operator: "exists",
        answerBoolean: true,
      }),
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
      false,
      false,
      true,
    ]);
    change(input("s"), "m");
    expect([shown("early"), shown("exact")]).toEqual([false, false]);
    change(input("s"), "z");
    expect([shown("early"), shown("exact"), shown("either")]).toEqual([
      false,
      false,
      true,
    ]);

    // Integer and Decimal conditions share numeric comparison.
    change(input("n"), "5");
    expect(shown("mixed")).toBe(true);
    change(input("s"), "");
    expect(shown("either")).toBe(false);
    change(input("n"), "1");
    expect(shown("either")).toBe(true);
  });
});

it.each(["17.5", "2147483648"])(
  "keeps the entry %s of an integer question as a draft",
  (entry) => {
    const { change, input, shown } = preview([
      { linkId: "n", type: "integer", text: "Number" },
      shownWhen("young", { question: "n", operator: "<", answerInteger: 18 }),
      shownWhen("open", {
        question: "n",
        operator: "exists",
        answerBoolean: false,
      }),
    ]);
    change(input("n"), entry);
    expect([shown("young"), shown("open")]).toEqual([false, true]);
  },
);

it.each(["choice", "integer"] as const)(
  "applies a selected integer option that is out of range (%s)",
  (type) => {
    const { item, shown } = preview([
      {
        linkId: "c",
        type,
        answerOption: [{ valueInteger: 2147483648 }, { valueInteger: 1 }],
      },
      shownWhen("answered", {
        question: "c",
        operator: "exists",
        answerBoolean: true,
      }),
    ]);
    expect(shown("answered")).toBe(false);
    fireEvent.click(within(item("c")).getByLabelText("1"));
    fireEvent.click(within(item("c")).getByLabelText("2147483648"));
    expect(shown("answered")).toBe(true);
  },
);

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
    expect(
      query(
        item("c"),
        "[data-slot=radio-group], [data-slot=checkbox-group]",
      ).getAttribute("role"),
    ).toBe("radiogroup");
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
    expect(
      query(
        item("c"),
        "[data-slot=radio-group], [data-slot=checkbox-group]",
      ).getAttribute("role"),
    ).toBe("group");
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
    const other = (linkId: string) =>
      input(linkId, '[aria-labelledby$="-other-label"]');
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
    const options = query(
      item("c"),
      "[data-slot=radio-group], [data-slot=checkbox-group]",
    );
    expect(options.className).toContain("flex-wrap");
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
    change(input("c", '[aria-labelledby$="-other-label"]'), "z");
    // A single-answer item keeps one answer, so the option replaces the free text.
    change(select, "1");
    expect(select.value).toBe("1");
    expect(input("c", '[aria-labelledby$="-other-label"]').value).toBe("");
    change(input("c", '[aria-labelledby$="-other-label"]'), "w");
    expect(select.value).toBe("");
    change(select, "");
    expect(select.value).toBe("");
    expect(input("c", '[aria-labelledby$="-other-label"]').value).toBe("w");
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
            {
              valueCoding: { code: "apple", display: "apple" },
              initialSelected: true,
            },
            { valueCoding: { code: "pear", display: "pear" } },
          ],
        },
        shownWhen("pear", {
          question: "c",
          operator: "=",
          answerCoding: { code: "pear" },
        }),
      ],
      { standard: true },
    );
    expect(input("c").value).toBe("apple");
    fireEvent.focus(input("c"));
    expect(
      within(item("c"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["apple", "pear"]);
    change(input("c"), "pe");
    expect(shown("pear")).toBe(false);
    change(input("c"), "pear");
    expect(shown("pear")).toBe(true);
  });
});

it("counts Escape in an autocomplete list as use of its editor", () => {
  const { store, input } = preview(
    [
      {
        linkId: "c",
        type: "choice",
        extension: [itemControl("autocomplete")],
        answerOption: [{ valueCoding: { code: "pear", display: "pear" } }],
      },
    ],
    { standard: true },
  );
  act(() =>
    store.updateRoot(
      (d) => {
        d.title = "Edited";
      },
      { label: "Rename" },
    ),
  );
  const other = render(
    <AnvilEditor
      store={createEditorStore({
        resourceType: "Questionnaire",
        status: "draft",
      })}
    />,
  );
  fireEvent.focus(input("c"));
  fireEvent.pointerDown(within(other.container).getByRole("tree"));
  fireEvent.keyDown(input("c"), { key: "Escape" });
  act(() => input("c").blur());
  fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
  expect(store.questionnaire().title).toBeUndefined();
});

it("leaves the editor that a host's listener moved the focus into on Escape in an autocomplete list", () => {
  const { store, input } = preview(
    [
      {
        linkId: "c",
        type: "choice",
        extension: [itemControl("autocomplete")],
        answerOption: [{ valueCoding: { code: "pear", display: "pear" } }],
      },
    ],
    { standard: true },
  );
  const otherStore = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
  });
  const other = render(<AnvilEditor store={otherStore} />);
  for (const each of [store, otherStore])
    act(() =>
      each.updateRoot(
        (d) => {
          d.title = "Edited";
        },
        { label: "Rename" },
      ),
    );
  const title = within(other.container).getByLabelText("Title");
  const listener = (event: KeyboardEvent) => {
    if (event.key === "Escape") title.focus();
  };
  fireEvent.focus(input("c"));
  window.addEventListener("keydown", listener, true);
  try {
    fireEvent.keyDown(input("c"), { key: "Escape" });
  } finally {
    window.removeEventListener("keydown", listener, true);
  }
  act(() => title.blur());
  fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
  expect([store, otherStore].map((each) => each.questionnaire().title)).toEqual(
    ["Edited", undefined],
  );
});

describe("preview inputs", () => {
  it("records and clears simple answers of every type", () => {
    const { input, change } = preview([
      { linkId: "integer", type: "integer" },
      { linkId: "decimal", type: "decimal" },
      { linkId: "date", type: "date" },
      { linkId: "month", type: "date", initial: [{ valueDate: "2024-05" }] },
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
    // FHIR dates can be partial, which a date picker cannot show or produce.
    expect(input("date").type).toBe("text");
    expect(input("month").value).toBe("2024-05");
    expect(Date.parse(input("dateTime").value)).toBe(
      Date.parse("2026-01-02T03:04:05Z"),
    );
    expect(input("text", "textarea").maxLength).toBe(20);
    const cases: Array<[string, string, string?]> = [
      ["integer", "4"],
      ["decimal", "2.5"],
      ["date", "2026-03-04"],
      ["dateTime", "2026-03-04T05:06:07Z"],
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

  it("keeps a time's leap second and fractional precision in the control and its branches", () => {
    const { change, getByRole, shown } = preview([
      { linkId: "time", type: "time", text: "Observed time" },
      shownWhen("before", {
        question: "time",
        operator: "<",
        answerTime: "13:00:00",
      }),
      shownWhen("whole", {
        question: "time",
        operator: "=",
        answerTime: "11:30:00",
      }),
      shownWhen("fraction", {
        question: "time",
        operator: "=",
        answerTime: "11:30:00.0",
      }),
      shownWhen("answered", {
        question: "time",
        operator: "exists",
        answerBoolean: true,
      }),
    ]);
    const field = getByRole("textbox", {
      name: "Observed time",
      description: "Use HH:mm:ss, with optional fractional seconds.",
    });
    change(field, "12:59:60");
    expect(field).toHaveProperty("value", "12:59:60");
    // A leap second precedes the next second.
    expect(shown("before")).toBe(true);
    expect(shown("answered")).toBe(true);
    change(field, "12:59:59");
    expect(shown("before")).toBe(true);
    change(field, "13:00:00");
    expect(shown("before")).toBe(false);
    change(field, "11:30:00.0");
    expect(field).toHaveProperty("value", "11:30:00.0");
    // A fraction keeps its written precision, so its order against a whole second is unknown.
    expect(shown("whole")).toBe(false);
    expect(shown("fraction")).toBe(true);
    change(field, "12:59:60.0");
    expect(field).toHaveProperty("value", "12:59:60.0");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(shown("before")).toBe(false);
    expect(shown("answered")).toBe(false);
    change(field, "");
    expect(field.hasAttribute("aria-invalid")).toBe(false);
    expect(shown("answered")).toBe(false);
  });

  it("keeps a typed dateTime offset and excludes incomplete edits from conditions", () => {
    const initial = "2026-06-30";
    const { change, getByRole, shown, store } = preview([
      {
        linkId: "observed",
        type: "dateTime",
        text: "Observed date and time",
        initial: [{ valueDateTime: initial }],
      },
      shownWhen("before", {
        question: "observed",
        operator: "<",
        answerDateTime: "2026-07-01T00:00:00Z",
      }),
      shownWhen("fraction", {
        question: "observed",
        operator: "=",
        answerDateTime: "2026-07-01T00:00:00.000Z",
      }),
      shownWhen("month", {
        question: "observed",
        operator: "=",
        answerDateTime: "2026-07",
      }),
      shownWhen("answered", {
        question: "observed",
        operator: "exists",
        answerBoolean: true,
      }),
    ]);
    const source = store.text();
    const input = () =>
      getByRole("textbox", { name: "Observed date and time" });
    expect(input()).toHaveProperty("value", initial);
    expect(shown("before")).toBe(true);
    expect(shown("answered")).toBe(true);
    const typed = "2026-07-01T00:59:60+01:00";
    change(input(), typed);
    expect(input()).toHaveProperty("value", typed);
    // A leap second precedes the next second.
    expect(shown("before")).toBe(true);
    change(input(), "2026-07-01T01:00");
    expect(input()).toHaveProperty("value", "2026-07-01T01:00");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(shown("before")).toBe(false);
    expect(shown("answered")).toBe(false);
    change(input(), "2026-07-01T01:00:00.000+01:00");
    expect(input()).toHaveProperty("value", "2026-07-01T01:00:00.000+01:00");
    expect(input().hasAttribute("aria-invalid")).toBe(false);
    expect(shown("fraction")).toBe(true);
    expect(shown("before")).toBe(false);
    change(input(), "2026-02-30T01:00:00Z");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(shown("answered")).toBe(false);
    change(input(), "2026-07");
    expect(shown("month")).toBe(true);
    expect(shown("answered")).toBe(true);
    fireEvent.click(getByRole("button", { name: "Reset answers" }));
    expect(input()).toHaveProperty("value", initial);
    expect(shown("before")).toBe(true);
    expect(shown("answered")).toBe(true);
    expect(store.text()).toBe(source);
  });

  it("preserves read-only temporal values and leaves incomplete repeat rows inactive", () => {
    const { change, getByRole, shown } = preview([
      {
        linkId: "read-only",
        type: "time",
        text: "Recorded time",
        readOnly: true,
        initial: [{ valueTime: "12:59:60" }],
      },
      { linkId: "times", type: "time", repeats: true, text: "Other times" },
      shownWhen("answered", {
        question: "times",
        operator: "exists",
        answerBoolean: true,
      }),
    ]);
    const recorded = getByRole("textbox", {
      name: "Recorded time",
    });
    expect(recorded).toHaveProperty("disabled", true);
    expect(recorded).toHaveProperty("value", "12:59:60");
    const first = getByRole("textbox", {
      name: "Other times Answer 1",
    });
    change(first, "11:30");
    expect(first).toHaveProperty("value", "11:30");
    expect(shown("answered")).toBe(false);
    change(first, "11:30:00");
    expect(shown("answered")).toBe(true);
    change(getByRole("textbox", { name: "Other times Answer 2" }), "12:00");
    expect(shown("answered")).toBe(true);
    change(first, "");
    expect(shown("answered")).toBe(false);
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
    expect(value().disabled).toBe(false);
    // The question declares no unit, so the answer keeps the typed one.
    expect(shown("kg")).toBe(true);
    change(unit(), "");
    expect(unit().value).toBe("");
    expect(shown("kg")).toBe(false);
    change(value(), "");
    expect(value().value).toBe("");
  });

  it("uses the Home Vitals authored quantity units with only the core plugin", () => {
    const measured = (linkId: string, code: string): QuestionnaireItem => ({
      linkId,
      type: "quantity",
      extension: [
        {
          url: UNIT_OPTION_URL,
          valueCoding: { system: UCUM_SYSTEM, code, display: code },
        },
      ],
    });
    const capture = definePlugin({
      id: "capture-quantity",
      previewRenderers: [
        {
          id: "capture",
          matches: (item) => item.type === "quantity",
          component: (props) => (
            <>
              <DefaultControl {...props} />
              <output>
                {JSON.stringify(props.answers.map(({ value }) => value))}
              </output>
            </>
          ),
        },
      ],
    });
    const { change, input, item, store } = preview(
      [
        measured("body-weight", "kg"),
        {
          linkId: "blood-pressure",
          type: "group",
          item: [
            measured("systolic", "mm[Hg]"),
            measured("diastolic", "mm[Hg]"),
          ],
        },
      ],
      { plugins: [corePlugin, capture] },
    );
    const before = store.text();
    for (const [id, value, code] of [
      ["body-weight", 72.5, "kg"],
      ["systolic", 118, "mm[Hg]"],
      ["diastolic", 76, "mm[Hg]"],
    ] as const) {
      change(input(id), String(value));
      expect(query(item(id), ".anvil-pv-unit").textContent).toBe(code);
      expect(query(item(id), "output").textContent).toBe(
        JSON.stringify([{ value, unit: code, system: UCUM_SYSTEM, code }]),
      );
      expect(
        within(item(id)).queryByRole("textbox", { name: "Unit" }),
      ).toBeNull();
    }
    expect(store.text()).toBe(before);
  });

  it("records a chosen unit without a system as unit text, as Grove does", () => {
    const { change, input, shown } = preview([
      {
        linkId: "q",
        type: "quantity",
        extension: [
          {
            url: UNIT_OPTION_URL,
            valueCoding: { code: "kg", display: "Kilogram" },
          },
        ],
      },
      shownWhen("text", {
        question: "q",
        operator: "=",
        answerQuantity: { value: 80, unit: "Kilogram" },
      }),
      shownWhen("coded", {
        question: "q",
        operator: "=",
        answerQuantity: { value: 80, system: UCUM_SYSTEM, code: "kg" },
      }),
    ]);
    change(input("q"), "80");
    expect([shown("text"), shown("coded")]).toEqual([true, false]);
  });

  it("records the chosen one of several unit options without a system", () => {
    const option = (code: string, display: string) => ({
      url: UNIT_OPTION_URL,
      valueCoding: { code, display },
    });
    const { change, input, item, shown } = preview([
      {
        linkId: "q",
        type: "quantity",
        extension: [option("kg", "Kilogram"), option("lb", "Pound")],
      },
      shownWhen("pounds", {
        question: "q",
        operator: "=",
        answerQuantity: { value: 80, unit: "Pound" },
      }),
      shownWhen("kilograms", {
        question: "q",
        operator: "=",
        answerQuantity: { value: 80, unit: "Kilogram" },
      }),
    ]);
    change(within(item("q")).getByRole("combobox", { name: "Unit" }), "1");
    change(input("q"), "80");
    expect([shown("pounds"), shown("kilograms")]).toEqual([true, false]);
  });

  it("records a chosen unit with the system of the first option with its code, as Grove does", () => {
    const code = "mm[Hg]";
    const condition = (linkId: string, system: string) =>
      shownWhen(linkId, {
        question: "q",
        operator: "=",
        answerQuantity: { value: 120, code, system, unit: "another label" },
      });
    const { change, input, item, shown } = preview([
      {
        linkId: "q",
        type: "quantity",
        extension: [
          {
            url: UNIT_OPTION_URL,
            valueCoding: { system: UCUM_SYSTEM, code, display: "Pressure" },
          },
          {
            url: UNIT_OPTION_URL,
            valueCoding: {
              system: "urn:local-units",
              code,
              display: "Pressure",
            },
          },
        ],
      },
      condition("ucum", UCUM_SYSTEM),
      condition("local", "urn:local-units"),
    ]);
    const select = within(item("q")).getByRole("combobox", { name: "Unit" });
    expect(
      within(select).getByRole("option", {
        name: "Pressure (mm[Hg], urn:local-units)",
      }),
    ).toBeTruthy();
    change(select, "1");
    change(input("q"), "120");
    // Grove identifies a chosen unit by its code, so both options record the first one.
    expect([shown("ucum"), shown("local")]).toEqual([true, false]);
    expect((select as HTMLSelectElement).value).toBe("0");
    change(select, "0");
    expect([shown("ucum"), shown("local")]).toEqual([true, false]);
  });

  it("uses fixed units and disables input for an external unexpanded unit value set", () => {
    const reference = "urn:example:units";
    const { change, input, item, shown } = preview([
      {
        linkId: "fixed",
        type: "quantity",
        extension: [
          {
            url: UNIT_URL,
            valueCoding: {
              system: UCUM_SYSTEM,
              code: "kg",
              display: "kilograms",
            },
          },
        ],
      },
      {
        linkId: "external",
        type: "quantity",
        extension: [{ url: UNIT_VALUE_SET_URL, valueCanonical: reference }],
      },
      shownWhen("matches", {
        question: "fixed",
        operator: "=",
        answerQuantity: {
          value: 5,
          system: UCUM_SYSTEM,
          code: "kg",
        },
      }),
    ]);
    change(input("fixed"), "5");
    expect(shown("matches")).toBe(true);
    expect(query(item("fixed"), ".anvil-pv-unit").textContent).toBe(
      "kilograms",
    );
    expect(input("external").disabled).toBe(true);
    expect(item("external").textContent).toContain(reference);
    expect(
      within(item("external")).queryByRole("textbox", { name: "Unit" }),
    ).toBeNull();
  });

  it("shows no follow-up for a default unit without a value", () => {
    const { change, input, shown } = preview([
      {
        linkId: "weight",
        type: "quantity",
        initial: [{ valueQuantity: { unit: "kg" } }],
        item: [{ linkId: "detail", type: "string", text: "Details" }],
      },
    ]);
    expect(shown("detail")).toBe(false);
    change(input("weight"), "3");
    expect(shown("detail")).toBe(true);
  });

  it.each(["display", "display-non-empty"])(
    "hides items with the usage mode %s",
    (valueCode) => {
      const { item } = preview(
        [
          {
            linkId: "review",
            type: "string",
            text: "Review",
            extension: [{ url: STANDARD_EXTENSIONS.usageMode, valueCode }],
          },
          {
            linkId: "both",
            type: "string",
            text: "Both",
            extension: [
              {
                url: STANDARD_EXTENSIONS.usageMode,
                valueCode: "capture-display",
              },
            ],
          },
        ],
        { standard: true },
      );
      expect(item("review").textContent).toBe("");
      expect(item("both").textContent).toContain("Both");
    },
  );

  it("records an initial value in the fixed unit of its question", () => {
    const { change, input, item, shown } = preview([
      {
        linkId: "q",
        type: "quantity",
        initial: [
          {
            valueQuantity: {
              value: 5,
              code: "kg",
              system: "urn:other-units",
              unit: "kilograms",
            },
          },
        ],
        extension: [
          {
            url: UNIT_URL,
            valueCoding: {
              system: UCUM_SYSTEM,
              code: "kg",
              display: "kilograms",
            },
          },
        ],
      },
      shownWhen("matches", {
        question: "q",
        operator: "=",
        answerQuantity: {
          value: 5,
          code: "kg",
          system: UCUM_SYSTEM,
        },
      }),
    ]);
    expect(shown("matches")).toBe(true);
    expect(input("q").disabled).toBe(false);
    expect(
      within(item("q")).queryByRole("combobox", { name: "Unit" }),
    ).toBeNull();
    change(input("q"), "6");
    expect(shown("matches")).toBe(false);
  });

  it("starts a quantity with several units in the first one, which counts as not chosen", () => {
    const { change, input, item, shown } = preview([
      {
        linkId: "q",
        type: "quantity",
        initial: [
          { valueQuantity: { value: 5, system: UCUM_SYSTEM, code: "kg" } },
        ],
        extension: ["g", "kg"].map((code) => ({
          url: UNIT_OPTION_URL,
          valueCoding: { system: UCUM_SYSTEM, code },
        })),
      },
      ...["g", "kg"].map((code) =>
        shownWhen(code, {
          question: "q",
          operator: "=",
          answerQuantity: { value: 5, system: UCUM_SYSTEM, code },
        }),
      ),
    ]);
    const unit = within(item("q")).getByRole<HTMLSelectElement>("combobox", {
      name: "Unit",
    });
    expect(input("q").value).toBe("5");
    expect(unit.value).toBe("0");
    expect([shown("g"), shown("kg")]).toEqual([false, false]);
    change(unit, "1");
    expect([shown("g"), shown("kg")]).toEqual([false, true]);
  });

  it("selects an initial time option and matches it in the spelling Grove records", () => {
    const { item, shown } = preview([
      {
        linkId: "q",
        type: "choice",
        answerOption: [
          { valueTime: "12:00:00.100", initialSelected: true },
          { valueTime: "13:00:00" },
        ],
      },
      shownWhen("matches", {
        question: "q",
        operator: "=",
        answerTime: "12:00:00.1",
      }),
    ]);
    const [first] = within(item("q")).getAllByRole<HTMLInputElement>("radio");
    expect(first?.getAttribute("aria-checked") ?? String(first?.checked)).toBe(
      "true",
    );
    expect(shown("matches")).toBe(true);
  });

  it("keeps blocked authored and stored quantities out of active enableWhen evidence", () => {
    const unit = (code: string) => ({
      url: UNIT_OPTION_URL,
      valueCoding: { system: UCUM_SYSTEM, code },
    });
    const numeric = { value: 5, system: UCUM_SYSTEM, code: "kg", unit: "kg" };
    const { store, uid, input, change, shown, item } = preview([
      {
        linkId: "external",
        type: "quantity",
        extension: [
          { url: UNIT_VALUE_SET_URL, valueCanonical: "urn:external" },
        ],
        initial: [{ valueQuantity: numeric }],
      },
      { linkId: "local", type: "quantity", extension: [unit("kg")] },
      ...["external", "local"].flatMap((question) => [
        shownWhen(`${question}-exists`, {
          question,
          operator: "exists",
          answerBoolean: true,
        }),
        shownWhen(`${question}-equals`, {
          question,
          operator: "=",
          answerQuantity: numeric,
        }),
      ]),
    ]);
    const before = store.text();
    expect(input("external").value).toBe("5");
    expect(input("external").disabled).toBe(true);
    // Grove keeps the number of a starting answer also where it offers no unit.
    expect([shown("external-exists"), shown("external-equals")]).toEqual([
      true,
      false,
    ]);
    change(input("local"), "5");
    expect([shown("local-exists"), shown("local-equals")]).toEqual([
      true,
      true,
    ]);
    expect(store.text()).toBe(before);
    const localUid = uid("local");
    const setUnits = (extension: QuestionnaireItem["extension"]) =>
      act(() =>
        store.update((doc) => {
          const quantity = findItem(doc, localUid);
          if (quantity) quantity.item.data.extension = extension;
        }),
      );
    setUnits([unit("g")]);
    const revised = store.text();
    expect(input("local").value).toBe("5");
    expect(input("local").disabled).toBe(true);
    expect([shown("local-exists"), shown("local-equals")]).toEqual([
      false,
      false,
    ]);
    setUnits([{ url: UNIT_VALUE_SET_URL, valueCanonical: "urn:external" }]);
    expect(shown("local-exists")).toBe(false);
    setUnits([unit("g")]);
    change(within(item("local")).getByRole("combobox", { name: "Unit" }), "0");
    expect(input("local").disabled).toBe(false);
    expect([shown("local-exists"), shown("local-equals")]).toEqual([
      true,
      false,
    ]);
    expect(store.text()).toBe(revised);
  });

  it("answers, changes and clears a yes / no question", () => {
    const { item } = preview([{ linkId: "b", type: "boolean" }]);
    const radio = (label: string) =>
      within(item("b")).getByLabelText<HTMLInputElement>(label);
    expect(
      within(item("b")).queryByRole("button", { name: "Clear" }),
    ).toBeNull();
    fireEvent.click(radio("Yes"));
    expect([isChecked(radio("Yes")), isChecked(radio("No"))]).toEqual([
      true,
      false,
    ]);
    fireEvent.click(radio("No"));
    expect([isChecked(radio("Yes")), isChecked(radio("No"))]).toEqual([
      false,
      true,
    ]);
    fireEvent.click(within(item("b")).getByRole("button", { name: "Clear" }));
    expect([isChecked(radio("Yes")), isChecked(radio("No"))]).toEqual([
      false,
      false,
    ]);
  });

  it("adds, edits and removes answers of a repeating question", () => {
    const { item, change, store } = preview([
      { linkId: "r", type: "string", text: "Reason", repeats: true },
    ]);
    const source = store.text();
    const question = () => within(item("r"));
    const rows = () =>
      question().getAllByRole<HTMLInputElement>("textbox", {
        name: /^Reason Answer \d+$/,
      });
    expect(rows().map((r) => r.value)).toEqual([""]);
    change(at(rows(), 0), "one");
    change(at(rows(), 1), "two");
    change(at(rows(), 2), "three");
    expect(rows().map((r) => r.value)).toEqual(["one", "two", "three", ""]);
    change(at(rows(), 1), "");
    expect(rows().map((r) => r.value)).toEqual(["one", "three", ""]);
    fireEvent.click(
      question().getByRole("button", { name: "Remove answer Reason Answer 2" }),
    );
    expect(rows().map((r) => r.value)).toEqual(["one", ""]);
    expect(
      question().getByRole<HTMLInputElement>("textbox", {
        name: "Reason Answer 1",
      }).value,
    ).toBe("one");
    expect(
      question().getByRole<HTMLInputElement>("textbox", {
        name: "Reason Answer 2",
      }).value,
    ).toBe("");
    expect(store.text()).toBe(source);
  });

  it("keeps initialized read-only repeat answers when removal is attempted", () => {
    const { item, store } = preview([
      {
        linkId: "r",
        type: "string",
        text: "Reason",
        repeats: true,
        readOnly: true,
        initial: [{ valueString: "First" }],
      },
    ]);
    const source = store.text();
    const question = within(item("r"));
    const remove = question.getByRole<HTMLButtonElement>("button", {
      name: "Remove answer Reason Answer 1",
    });
    expect(remove.disabled).toBe(true);
    fireEvent.click(remove);
    expect(
      question
        .getAllByRole<HTMLInputElement>("textbox")
        .map((input) => input.value),
    ).toEqual(["First", ""]);
    expect(store.text()).toBe(source);
  });

  it("names Preview choice groups and keeps their option labels", () => {
    const { root } = preview([
      { linkId: "b", type: "boolean", text: "Continue?" },
      {
        linkId: "r",
        type: "choice",
        text: "Preferred color",
        answerOption: [{ valueString: "Red" }, { valueString: "Blue" }],
      },
      {
        linkId: "c",
        type: "choice",
        text: "Available colors",
        repeats: true,
        answerOption: [{ valueString: "Red" }, { valueString: "Blue" }],
      },
    ]);
    const view = within(root());
    const boolean = view.getByRole("radiogroup", { name: "Continue?" });
    const radio = view.getByRole("radiogroup", { name: "Preferred color" });
    const checkboxes = view.getByRole("group", { name: "Available colors" });
    expect(within(boolean).getByRole("radio", { name: "Yes" })).toBeTruthy();
    expect(within(radio).getByRole("radio", { name: "Red" })).toBeTruthy();
    expect(
      within(checkboxes).getByRole("checkbox", { name: "Blue" }),
    ).toBeTruthy();
  });

  it("names the open-choice Other input and marks required controls", () => {
    const { root } = preview(
      [
        {
          linkId: "c",
          type: "open-choice",
          text: "Color",
          answerOption: [{ valueString: "Red" }],
        },
        { linkId: "b", type: "boolean", text: "Agree?", required: true },
        { linkId: "n", type: "string", text: "Name", required: true },
        { linkId: "q", type: "quantity", text: "Weight", required: true },
        {
          linkId: "r",
          type: "string",
          text: "Aliases",
          required: true,
          repeats: true,
        },
      ],
      { uiLocale: "de" },
    );
    const view = within(root());
    const other = view.getByRole("textbox", { name: "Color Andere" });
    expect(other.getAttribute("aria-required")).toBe(null);
    expect(
      view
        .getByRole("radiogroup", { name: /Color/ })
        .getAttribute("aria-required"),
    ).toBe(null);
    expect(
      view
        .getByRole("radiogroup", { name: /Agree\?/ })
        .getAttribute("aria-required"),
    ).toBe("true");
    expect(
      view.getByRole("textbox", { name: /Name/ }).getAttribute("aria-required"),
    ).toBe("true");
    expect(
      view
        .getByRole("spinbutton", { name: /Weight/ })
        .getAttribute("aria-required"),
    ).toBe("true");
    expect(
      view
        .getByRole("textbox", { name: /Aliases.*Antwort 1/ })
        .getAttribute("aria-required"),
    ).toBe("true");
  });

  it("localizes repeat ordinals and keeps each Boolean answer in its own radio group", () => {
    const { root, change } = preview(
      [
        { linkId: "b", type: "boolean", text: "Einverstanden?", repeats: true },
        { linkId: "q", type: "quantity", text: "Gewicht", repeats: true },
      ],
      { uiLocale: "de" },
    );
    const view = within(root());
    const first = view.getByRole("radiogroup", {
      name: "Einverstanden? Antwort 1",
    });
    const yes = within(first).getByRole<HTMLInputElement>("radio", {
      name: "Ja",
    });
    fireEvent.click(yes);
    const second = view.getByRole("radiogroup", {
      name: "Einverstanden? Antwort 2",
    });
    const no = within(second).getByRole<HTMLInputElement>("radio", {
      name: "Nein",
    });
    fireEvent.click(no);
    expect(isChecked(yes)).toBe(true);
    expect(isChecked(no)).toBe(true);
    change(view.getByRole("spinbutton", { name: "Gewicht Antwort 1" }), "73");
    expect(
      view.getByRole("spinbutton", { name: "Gewicht Antwort 2" }),
    ).toBeTruthy();
    const secondUnit = view.getByRole<HTMLInputElement>("textbox", {
      name: "Gewicht Antwort 2 Einheit",
    });
    change(secondUnit, "g");
    expect(secondUnit.value).toBe("g");
    expect(
      view.getByRole<HTMLInputElement>("textbox", {
        name: "Gewicht Antwort 1 Einheit",
      }).value,
    ).toBe("");
  });
});

it("marks a preview in the selected questionnaire language and uses translated labels", () => {
  const translated = (value: string) => ({
    extension: [
      {
        url: "http://hl7.org/fhir/StructureDefinition/translation",
        extension: [
          { url: "lang", valueCode: "ar" },
          { url: "content", valueString: value },
        ],
      },
    ],
  });
  const { store, root, getByRole, getByText } = preview(
    [
      {
        linkId: "color",
        type: "choice",
        text: "Color",
        _text: translated("اللون"),
        answerOption: [
          {
            valueCoding: {
              code: "r",
              display: "Red",
              _display: translated("أحمر"),
            },
          },
        ],
      },
    ],
    { extra: { language: "en", title: "Example", _title: translated("مثال") } },
  );
  const source = store.text();
  const language = getByRole("combobox", { name: "Preview language" });
  expect(
    getByRole("option", { name: "Source language: English (en)" }),
  ).toBeTruthy();
  expect(getByRole("option", { name: "Arabic (ar)" })).toBeTruthy();
  fireEvent.change(language, { target: { value: "ar" } });
  expect(root().querySelector<HTMLElement>(".anvil-pv-form")?.dir).toBe("rtl");
  act(() => store.setLanguage("ar-SA"));
  const form = root().querySelector<HTMLElement>(".anvil-pv-form");
  expect([form?.lang, form?.dir]).toEqual(["ar-SA", "rtl"]);
  expect(getByRole("heading", { name: "مثال" })).toBeTruthy();
  expect(getByText("اللون")).toBeTruthy();
  expect(getByText("أحمر")).toBeTruthy();
  fireEvent.change(language, { target: { value: "" } });
  expect(root().querySelector<HTMLElement>(".anvil-pv-form")?.dir).toBe("ltr");
  expect(getByText("Red")).toBeTruthy();
  expect(store.text()).toBe(source);
});

describe("translated displays", () => {
  const into = (...contents: object[]) => ({
    extension: contents.map((content) => ({
      url: "http://hl7.org/fhir/StructureDefinition/translation",
      extension: [
        { url: "lang", valueCode: "de" },
        { url: "content", ...content },
      ],
    })),
  });
  const german = into({ valueString: "Hallo" });
  const inGerman = (
    item: Partial<QuestionnaireItem>,
    extra: Partial<Questionnaire> = {},
  ) => {
    const result = preview(
      [{ linkId: "q", type: "choice", text: "Question", ...item }],
      { extra: { language: "en", ...extra } },
    );
    act(() => {
      result.store.setLanguage("de");
    });
    return result;
  };

  it.each([
    ["an empty", { valueString: "" }],
    ["a blank", { valueString: "  " }],
  ])("shows the source when %s translation comes first", (_name, first) => {
    const { root } = inGerman({
      text: "Hi",
      _text: into(first, { valueString: "Hallo" }),
    });
    expect(root().textContent).toContain("Hi");
    expect(root().textContent).not.toContain("Hallo");
  });

  it("reads a Markdown translation", () => {
    const { getByText } = inGerman({
      text: "Hi",
      _text: into({ valueMarkdown: "Hallo" }),
    });
    expect(getByText("Hallo")).toBeTruthy();
  });

  it("keeps the display of UCUM options and units", () => {
    const system = "http://unitsofmeasure.org";
    const option = inGerman({
      answerOption: [
        {
          valueCoding: {
            system,
            code: "mm[Hg]",
            display: "mm[Hg]",
            _display: german,
          },
        },
      ],
    });
    expect(option.getByText("mm[Hg]")).toBeTruthy();
    cleanup();

    const unit = (unitSystem: string) =>
      inGerman({
        type: "quantity",
        extension: [
          {
            url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unitOption",
            valueCoding: {
              system: unitSystem,
              code: "kg",
              display: "kg",
              _display: german,
            },
          },
        ],
      });
    expect(unit(system).getByText("kg")).toBeTruthy();
    cleanup();
    expect(unit("urn:units").getByText("Hallo")).toBeTruthy();
  });

  it.each(["#greetings", "http://example.org/vs", "http://example.org/vs|1"])(
    "translates the choices of the contained value set %s",
    (answerValueSet) => {
      const concept = (code: string) => [
        {
          code,
          display: code,
          _display: into({ valueString: `${code} (de)` }),
        },
      ];
      const contained = (extra: object) => [
        {
          resourceType: "ValueSet",
          id: "greetings",
          url: "http://example.org/vs",
          version: "1",
          status: "active",
          compose: {
            include: [
              { system: "urn:greetings", concept: concept("composed") },
            ],
          },
          ...extra,
        },
      ];
      const composed = inGerman(
        { answerValueSet },
        { contained: contained({}) },
      );
      expect(composed.getByText("composed (de)")).toBeTruthy();
      cleanup();
      const expanded = inGerman(
        { answerValueSet },
        {
          contained: contained({
            expansion: {
              contains: [{ abstract: true, contains: concept("expanded") }],
            },
          }),
        },
      );
      expect(expanded.getByText("expanded (de)")).toBeTruthy();
      expect(expanded.queryByText(/composed/)).toBeNull();
    },
  );

  it("keeps a private-use language apart from its primary language", () => {
    const { store, root } = preview([
      {
        linkId: "t",
        type: "display",
        text: "Hello",
        _text: {
          extension: ["fr", "fr-x-formal"].map((language) => ({
            url: "http://hl7.org/fhir/StructureDefinition/translation",
            extension: [
              { url: "lang", valueCode: language },
              {
                url: "content",
                valueString: language === "fr" ? "Bonjour" : "Salutations",
              },
            ],
          })),
        },
      },
    ]);
    act(() => {
      store.setLanguage("fr-x-formal");
    });
    expect(root().textContent).toContain("Salutations");
    expect(root().textContent).not.toContain("Bonjour");
  });

  it("keeps two tags apart that a locale writes the same way", () => {
    const { store, root } = preview([
      {
        linkId: "t",
        type: "display",
        text: "Hello",
        _text: {
          extension: [
            ["tl", "Tagalog"],
            ["fil", "Filipino"],
          ].map(([language, content]) => ({
            url: "http://hl7.org/fhir/StructureDefinition/translation",
            extension: [
              { url: "lang", valueCode: language },
              { url: "content", valueString: content },
            ],
          })),
        },
      },
    ]);
    act(() => {
      store.setLanguage("tl");
    });
    expect(root().textContent).toContain("Tagalog");
    act(() => {
      store.setLanguage("fil");
    });
    expect(root().textContent).toContain("Filipino");
    expect(root().textContent).not.toContain("Tagalog");
    const select = root().querySelector("select");
    expect(select?.value).toBe("fil");
    expect([...(select?.options ?? [])].map(({ value }) => value)).toEqual([
      "",
      "fil",
      "tl",
    ]);
  });

  it.each([
    ["he", "iw"],
    ["iw", "he"],
    ["id", "in"],
  ])(
    "reads a translation for a reader of %s that names the language %s",
    (reader, written) => {
      const { store, root } = preview([
        {
          linkId: "t",
          type: "display",
          text: "Hello",
          _text: {
            extension: [
              {
                url: "http://hl7.org/fhir/StructureDefinition/translation",
                extension: [
                  { url: "lang", valueCode: written },
                  { url: "content", valueString: "Translated" },
                ],
              },
            ],
          },
        },
      ]);
      act(() => {
        store.setLanguage(reader);
      });
      expect(root().textContent).toContain("Translated");
    },
  );

  it("does not translate a value set written in the language it is read in", () => {
    const { root } = preview(
      [{ linkId: "c", type: "choice", answerValueSet: "#v" }],
      {
        extra: {
          language: "en-US",
          contained: [
            {
              resourceType: "ValueSet",
              id: "v",
              status: "active",
              language: "en-US",
              expansion: {
                timestamp: "2026-01-01",
                contains: [
                  {
                    system: "urn:a",
                    code: "c",
                    display: "Color",
                    _display: {
                      extension: [
                        {
                          url: "http://hl7.org/fhir/StructureDefinition/translation",
                          extension: [
                            { url: "lang", valueCode: "en" },
                            { url: "content", valueString: "Colour" },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    );
    expect(root().textContent).toContain("Color");
    expect(root().textContent).not.toContain("Colour");
  });

  it("reads the source for a selected language that is the questionnaire's own", () => {
    const { root, store } = preview(
      [
        {
          linkId: "r",
          type: "reference",
          text: "Where?",
          _text: {
            extension: [
              {
                url: "http://hl7.org/fhir/StructureDefinition/translation",
                extension: [
                  { url: "lang", valueCode: "en" },
                  { url: "content", valueString: "Which place?" },
                ],
              },
            ],
          },
          answerOption: [
            {
              valueReference: {
                reference: "Location/1",
                display: "Center",
                _display: {
                  extension: [
                    {
                      url: "http://hl7.org/fhir/StructureDefinition/translation",
                      extension: [
                        { url: "lang", valueCode: "en" },
                        { url: "content", valueString: "Centre" },
                      ],
                    },
                  ],
                },
              },
            },
          ],
        },
      ],
      { extra: { language: "en-US" } },
    );
    act(() => {
      store.setLanguage("en-US");
    });
    expect(root().textContent).toContain("Center");
    expect(root().textContent).not.toMatch(/Centre|Which place/);
  });

  it("reads a value set in a language of its own in the language the reader asked for, also the questionnaire's own", () => {
    const { item, store, root } = preview(
      [
        {
          linkId: "q",
          type: "display",
          text: "Hello",
          _text: {
            extension: [
              {
                url: "http://hl7.org/fhir/StructureDefinition/translation",
                extension: [
                  { url: "lang", valueCode: "tl" },
                  { url: "content", valueString: "Kumusta" },
                ],
              },
            ],
          },
        },
        { linkId: "c", type: "choice", answerValueSet: "#v" },
      ],
      {
        extra: {
          language: "fil",
          contained: [
            {
              resourceType: "ValueSet",
              id: "v",
              status: "active",
              language: "en",
              expansion: {
                timestamp: "2026-01-01",
                contains: [
                  {
                    system: "urn:a",
                    code: "l",
                    display: "Language",
                    _display: {
                      extension: [
                        {
                          url: "http://hl7.org/fhir/StructureDefinition/translation",
                          extension: [
                            { url: "lang", valueCode: "tl" },
                            { url: "content", valueString: "Tagalog" },
                          ],
                        },
                        {
                          url: "http://hl7.org/fhir/StructureDefinition/translation",
                          extension: [
                            { url: "lang", valueCode: "fil" },
                            { url: "content", valueString: "Filipino" },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    );
    act(() => {
      store.setLanguage("tl");
    });
    expect(item("c").textContent).toContain("Tagalog");
    expect(
      within(root()).getByRole("combobox", { name: /language/i }),
    ).toHaveProperty("value", "tl");
  });

  it("tells references apart whose labels collide, also by identifier system and after naming targets", () => {
    const { item, store } = preview([
      {
        linkId: "r",
        type: "reference",
        text: "Where?",
        _text: {
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/translation",
              extension: [
                { url: "lang", valueCode: "de" },
                { url: "content", valueString: "Wo?" },
              ],
            },
          ],
        },
        answerOption: [
          {
            valueReference: {
              reference: "Location/1",
              display: "Office",
              _display: {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/translation",
                    extension: [
                      { url: "lang", valueCode: "de" },
                      { url: "content", valueString: "Büro" },
                    ],
                  },
                ],
              },
            },
          },
          {
            valueReference: {
              reference: "Location/2",
              display: "Study",
              _display: {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/translation",
                    extension: [
                      { url: "lang", valueCode: "de" },
                      { url: "content", valueString: "Büro" },
                    ],
                  },
                ],
              },
            },
          },
          {
            valueReference: {
              reference: "Location/3",
              display: "Hall",
              _display: {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/translation",
                    extension: [
                      { url: "lang", valueCode: "de" },
                      { url: "content", valueString: "Büro (Location/1)" },
                    ],
                  },
                ],
              },
            },
          },
          { valueReference: { identifier: { system: "urn:a", value: "123" } } },
          { valueReference: { identifier: { system: "urn:b", value: "123" } } },
        ],
      },
    ]);
    act(() => {
      store.setLanguage("de");
    });
    const shown = labels(item("r"));
    expect(new Set(shown).size).toBe(5);
    expect(shown.slice(3)).toEqual(["123 (urn:a)", "123 (urn:b)"]);
  });

  it("reads a value set without a language of its own like the questionnaire", () => {
    const { item, store } = preview(
      [
        {
          linkId: "q",
          type: "display",
          text: "Hello",
          _text: { extension: [TL] },
        },
        { linkId: "c", type: "choice", answerValueSet: "#v" },
      ],
      {
        extra: {
          language: "fil",
          contained: [
            {
              resourceType: "ValueSet",
              id: "v",
              status: "active",
              expansion: {
                timestamp: "2026-01-01",
                contains: [
                  {
                    system: "urn:a",
                    code: "s",
                    display: "Source",
                    _display: {
                      extension: [
                        {
                          url: "http://hl7.org/fhir/StructureDefinition/translation",
                          extension: [
                            { url: "lang", valueCode: "tl" },
                            { url: "content", valueString: "Tagalog" },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    );
    act(() => {
      store.setLanguage("tl");
    });
    expect(item("c").textContent).toContain("Source");
    expect(item("c").textContent).not.toContain("Tagalog");
  });

  it("reports the language the reader chose to the host, also where the source serves it", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "fil",
      item: [
        {
          type: "string",
          linkId: "note",
          text: "Note",
          _text: { extension: [TL] },
        },
      ],
    });
    const renderPreviewResult = vi.fn((_context: PreviewResultContext) => null);
    const { getByRole } = render(
      <AnvilEditor store={store} renderPreviewResult={renderPreviewResult} />,
    );
    fireEvent.click(getByRole("button", { name: "Preview" }));
    expect(renderPreviewResult.mock.lastCall?.[0].language).toBe("fil");
    act(() => {
      store.setLanguage("tl");
    });
    expect(renderPreviewResult.mock.lastCall?.[0].language).toBe("tl");
  });

  it("shows an imported code that is not a string as a numbered option", () => {
    const { item } = preview([
      {
        linkId: "c",
        type: "choice",
        text: "Pick",
        answerOption: [
          { valueCoding: { code: 123 } as unknown as { code: string } },
          { valueString: "Other" },
        ],
      },
    ]);
    expect(labels(item("c"))).toEqual(["Option 1", "Other"]);
  });

  it("ends the numbered names of references also with a name that ignores the number", () => {
    const reference = (display: string, target: string) => ({
      valueReference: { display, reference: target },
    });
    const shown = optionEntries(
      {
        linkId: "r",
        type: "reference",
        answerOption: [
          reference("A", "Location/1"),
          reference("A", "Location/2"),
          reference("A (Location/1)", "Location/3"),
        ],
      },
      undefined,
      undefined,
      (key) => key,
    ).map(({ label }) => label);
    expect(new Set(shown).size).toBe(3);
  });

  it("tells references apart from every other option, with distinct labels in the end", () => {
    const reference = (display: string, target: Record<string, unknown>) => ({
      valueReference: { display, ...target },
    });
    const { item } = preview([
      {
        linkId: "r",
        type: "reference",
        text: "Where?",
        answerOption: [
          { valueString: "Office" },
          reference("Office", { reference: "Location/1" }),
          reference("Home", { identifier: { system: "urn:a", value: "123" } }),
          reference("Home", { identifier: { value: "urn:a 123" } }),
          reference("Desk", { identifier: { system: "urn:a", value: "123" } }),
          reference("Desk", { reference: "Location/2" }),
          reference("Desk (urn:a 123)", { reference: "Location/3" }),
          reference("Desk (urn:a 123, Reference)", {
            reference: "Location/4",
          }),
          reference(" Hall ", { reference: "Location/5" }),
          reference("Hall", { reference: "Location/6" }),
          reference("Room", { identifier: { system: "urn:a", value: "1" } }),
          reference("Room", { identifier: { system: "urn:b", value: "1" } }),
          reference("Lab", { reference: "Location/7" }),
          reference("Lab", { reference: "Location/7" }),
        ],
      },
    ]);
    const shown = labels(item("r")).map((label) =>
      label.replaceAll(/\s+/g, " ").trim(),
    );
    expect(shown.slice(0, 12)).toEqual([
      "Office",
      "Office (Location/1)",
      "Home (123)",
      "Home (urn:a 123)",
      "Desk (123)",
      "Desk (Location/2)",
      "Desk (urn:a 123)",
      "Desk (urn:a 123, Reference)",
      "Hall (Location/5)",
      "Hall (Location/6)",
      "Room (1, urn:a)",
      "Room (1, urn:b)",
    ]);
    expect(new Set(shown).size).toBe(shown.length);
  });

  it("names the target of references whose translated displays read the same", () => {
    const { item, store } = preview([
      {
        linkId: "r",
        type: "reference",
        text: "Where?",
        _text: {
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/translation",
              extension: [
                { url: "lang", valueCode: "de" },
                { url: "content", valueString: "Wo?" },
              ],
            },
          ],
        },
        answerOption: [
          {
            valueReference: {
              reference: "Location/1",
              display: "Office",
              _display: {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/translation",
                    extension: [
                      { url: "lang", valueCode: "de" },
                      { url: "content", valueString: "Büro" },
                    ],
                  },
                ],
              },
            },
          },
          {
            valueReference: {
              reference: "Location/2",
              display: "Study",
              _display: {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/translation",
                    extension: [
                      { url: "lang", valueCode: "de" },
                      { url: "content", valueString: "Büro" },
                    ],
                  },
                ],
              },
            },
          },
          { valueReference: { identifier: { value: "123" } } },
        ],
      },
    ]);
    act(() => {
      store.setLanguage("de");
    });
    expect(labels(item("r"))).toEqual([
      "Büro (Location/1)",
      "Büro (Location/2)",
      "123",
    ]);
  });

  it("reads the display of a reference option in the reader's language", () => {
    const { root, store } = preview([
      {
        linkId: "r",
        type: "reference",
        text: "Where?",
        _text: {
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/translation",
              extension: [
                { url: "lang", valueCode: "en-x-formal" },
                { url: "content", valueString: "Location?" },
              ],
            },
          ],
        },
        answerOption: [
          {
            valueReference: {
              reference: "Location/1",
              display: "Office",
              _display: {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/translation",
                    extension: [
                      { url: "lang", valueCode: "en-x-formal" },
                      { url: "content", valueString: "Place of business" },
                    ],
                  },
                ],
              },
            },
          },
        ],
      },
    ]);
    act(() => {
      store.setLanguage("en-x-formal");
    });
    expect(root().textContent).toContain("Place of business");
  });

  it("reads a value set in a language of its own in the questionnaire's language", () => {
    const { root } = preview(
      [{ linkId: "c", type: "choice", answerValueSet: "#v" }],
      {
        extra: {
          language: "id",
          contained: [
            {
              resourceType: "ValueSet",
              id: "v",
              status: "active",
              language: "en",
              expansion: {
                timestamp: "2026-01-01",
                contains: [
                  {
                    system: "urn:a",
                    code: "y",
                    display: "Yes",
                    _display: {
                      extension: [
                        {
                          url: "http://hl7.org/fhir/StructureDefinition/translation",
                          extension: [
                            { url: "lang", valueCode: "in" },
                            { url: "content", valueString: "Ya" },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    );
    expect(root().textContent).toContain("Ya");
    expect(root().textContent).not.toContain("Yes");
  });

  it("reads the exact language, then the primary language, then the source", () => {
    const text = (...languages: string[]) => ({
      linkId: languages.join(),
      type: "display" as const,
      text: `source of ${languages.join()}`,
      _text: {
        extension: languages.map((language) => ({
          url: "http://hl7.org/fhir/StructureDefinition/translation",
          extension: [
            { url: "lang", valueCode: language },
            { url: "content", valueString: `in ${language}` },
          ],
        })),
      },
    });
    const { store, root } = preview([
      text("zh", "zh-hant-tw"),
      text("zh"),
      text("zh-Hant"),
      { ...text("zh"), linkId: "blank", text: " " },
    ]);
    act(() => {
      store.setLanguage("zh-Hant-TW");
    });
    const shown = root().textContent;
    expect(shown).toContain("in zh-hant-tw");
    // The blank source text shows no translation.
    expect(shown.match(/in zh(?!-)/g)).toHaveLength(1);
    expect(shown).toContain("source of zh-Hant");
    expect(shown).not.toContain("in zh-Hant");
  });
});

it("shows the source as written beside a translation into its language", () => {
  const { store, item } = preview(
    [
      {
        linkId: "color",
        type: "string",
        text: "Favorite color",
        _text: {
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/translation",
              extension: [
                { url: "lang", valueCode: "en" },
                { url: "content", valueString: "Favourite colour" },
              ],
            },
          ],
        },
      },
    ],
    { extra: { language: "en-US" } },
  );
  expect(item("color").textContent).toContain("Favorite color");
  act(() => store.setLanguage("en"));
  expect(item("color").textContent).toContain("Favourite colour");
});

it("hides an unevaluated SDC expression instead of treating it as unconditional", () => {
  const { shown } = preview([
    {
      linkId: "adult-only",
      type: "display",
      extension: [
        {
          url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
          valueExpression: {
            language: "text/fhirpath",
            expression:
              "%resource.item.where(linkId = 'age').answer.value.first() >= 18",
          },
        },
      ],
    },
  ]);
  expect(shown("adult-only")).toBe(false);
});

it("evaluates the following and preceding axes and preserves surviving group answers on removal", () => {
  const { store, root, getByRole } = preview([
    {
      linkId: "round",
      type: "group",
      text: "Round",
      repeats: true,
      item: [
        { linkId: "score", type: "integer", text: "Score" },
        {
          ...shownWhen("early", {
            question: "gate",
            operator: "=",
            answerBoolean: true,
          }),
          text: "Early branch",
        },
        { linkId: "gate", type: "boolean", text: "Gate" },
        {
          ...shownWhen("late", {
            question: "gate",
            operator: "=",
            answerBoolean: true,
          }),
          text: "Late branch",
        },
      ],
    },
  ]);
  const source = store.text();
  fireEvent.click(getByRole("button", { name: "Add another group" }));
  const rounds = () => within(root()).getAllByRole("group", { name: /^Round/ });
  const first = within(at(rounds(), 0));
  const second = within(at(rounds(), 1));
  fireEvent.change(first.getByLabelText("Score"), { target: { value: "14" } });
  fireEvent.change(second.getByLabelText("Score"), { target: { value: "23" } });
  fireEvent.click(first.getByRole("radio", { name: "Yes" }));
  fireEvent.click(second.getByRole("radio", { name: "No" }));
  expect(first.getByText("Early branch")).toBeTruthy(); // nearest following in round one
  expect(first.getByText("Late branch")).toBeTruthy();
  expect(second.getByText("Early branch")).toBeTruthy(); // nearest preceding in round one
  expect(second.queryByText("Late branch")).toBeNull();
  fireEvent.click(first.getByRole("button", { name: "Remove group 1" }));
  const remaining = within(at(rounds(), 0));
  expect(remaining.getByLabelText<HTMLInputElement>("Score").value).toBe("23");
  expect(remaining.queryByText("Early branch")).toBeNull();
  expect(remaining.queryByText("Late branch")).toBeNull();
  expect(store.text()).toBe(source);
});

it("keeps follow-up answers with their selected choices and reads the whole ancestor question", () => {
  const { root, getByRole } = preview([
    {
      linkId: "colors",
      type: "choice",
      text: "Colors",
      repeats: true,
      answerOption: [
        { valueCoding: { code: "r", display: "Red" } },
        { valueCoding: { code: "b", display: "Blue" } },
      ],
      item: [
        { linkId: "note", type: "string", text: "Note" },
        {
          ...shownWhen("with-red", {
            question: "colors",
            operator: "=",
            answerCoding: { code: "r" },
          }),
          text: "Red was chosen",
        },
      ],
    },
  ]);
  fireEvent.click(getByRole("checkbox", { name: "Red" }));
  fireEvent.click(getByRole("checkbox", { name: "Blue" }));
  const answer = (number: number) =>
    within(root()).getByRole("group", { name: `Answer ${number}` });
  expect(within(answer(1)).getByText("Red was chosen")).toBeTruthy();
  expect(within(answer(2)).getByText("Red was chosen")).toBeTruthy();
  fireEvent.change(within(answer(1)).getByLabelText("Note"), {
    target: { value: "Red note" },
  });
  fireEvent.change(within(answer(2)).getByLabelText("Note"), {
    target: { value: "Blue note" },
  });
  fireEvent.click(getByRole("checkbox", { name: "Red" }));
  expect(within(root()).getByLabelText<HTMLInputElement>("Note").value).toBe(
    "Blue note",
  );
  expect(within(root()).queryByText("Red was chosen")).toBeNull();
  fireEvent.click(getByRole("checkbox", { name: "Red" }));
  expect(within(answer(1)).getByLabelText<HTMLInputElement>("Note").value).toBe(
    "Blue note",
  );
  expect(within(answer(2)).getByLabelText<HTMLInputElement>("Note").value).toBe(
    "",
  );
});

it.each([
  ["checkbox", undefined],
  ["list", "drop-down"],
])("clears the other options for an exclusive one in a %s", (kind, control) => {
  const code = (value: string) => ({ code: value, display: value });
  const items: QuestionnaireItem[] = [
    {
      linkId: "symptoms",
      type: "choice",
      repeats: true,
      ...(control && {
        extension: [
          {
            url: STANDARD_EXTENSIONS.itemControl,
            valueCodeableConcept: {
              coding: [{ system: ITEM_CONTROL_SYSTEM, code: control }],
            },
          },
        ],
      }),
      answerOption: [
        { valueCoding: code("cough") },
        { valueCoding: code("fever") },
        {
          valueCoding: code("none"),
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/questionnaire-optionExclusive",
              valueBoolean: true,
            },
          ],
        },
      ],
    },
    ...["cough", "fever", "none"].map((value) =>
      shownWhen(`has-${value}`, {
        question: "symptoms",
        operator: "=",
        answerCoding: { code: value },
      }),
    ),
  ];
  const { item, shown } = preview(items, { standard: true });
  const symptoms = within(item("symptoms"));
  const add = (name: string) => {
    if (kind === "checkbox") {
      fireEvent.click(symptoms.getByRole("checkbox", { name }));
      return;
    }
    const option = symptoms.getByRole<HTMLOptionElement>("option", { name });
    option.selected = true;
    fireEvent.change(symptoms.getByRole("listbox"));
  };
  const selected = () =>
    ["cough", "fever", "none"].filter((value) => shown(`has-${value}`));
  add("cough");
  add("fever");
  expect(selected()).toEqual(["cough", "fever"]);
  add("none");
  expect(selected()).toEqual(["none"]);
  add("cough");
  expect(selected()).toEqual(["cough"]);
});

it("tells time options apart that record the same time", () => {
  const { item, shown } = preview([
    {
      linkId: "times",
      type: "choice",
      repeats: true,
      answerOption: [
        { valueTime: "23:59:60", initialSelected: true },
        { valueTime: "23:59:60.0", initialSelected: true },
      ],
    },
    shownWhen("selected", {
      question: "times",
      operator: "=",
      answerTime: "23:59:60",
    }),
  ]);
  const boxes = () => within(item("times")).getAllByRole("checkbox");
  fireEvent.click(at(boxes(), 0));
  expect(boxes().map(isChecked)).toEqual([false, true]);
  expect(shown("selected")).toBe(true);
  fireEvent.click(at(boxes(), 1));
  expect(shown("selected")).toBe(false);
  fireEvent.click(at(boxes(), 1));
  expect(shown("selected")).toBe(true);
});

it("counts a starting date with a day its month does not have", () => {
  const { shown } = preview([
    {
      linkId: "when",
      type: "dateTime",
      initial: [{ valueDateTime: "2026-02-29" }],
    },
    shownWhen("answered", {
      question: "when",
      operator: "exists",
      answerBoolean: true,
    }),
  ]);
  expect(shown("answered")).toBe(true);
});

it("states that an expression can hide items", () => {
  const { root } = preview([
    {
      linkId: "score",
      type: "integer",
      extension: [
        {
          url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression",
          valueExpression: { language: "text/fhirpath", expression: "1" },
        },
      ],
    },
  ]);
  expect(
    within(root()).getByText(/does not evaluate the expressions/),
  ).toBeTruthy();
});

it("keeps the answers beneath a question whose one answer changes", () => {
  const { shown, getAllByLabelText } = preview([
    {
      linkId: "smokes",
      type: "boolean",
      item: [{ linkId: "daily", type: "boolean" }],
    },
    shownWhen("cigarettes", {
      question: "daily",
      operator: "=",
      answerBoolean: true,
    }),
  ]);
  fireEvent.click(at(getAllByLabelText("Yes"), 0));
  fireEvent.click(at(getAllByLabelText("Yes"), 1));
  expect(shown("cigarettes")).toBe(true);
  fireEvent.click(at(getAllByLabelText("No"), 0));
  expect(shown("cigarettes")).toBe(true);
});

it("selects and clears only the option with the same Coding system and code", () => {
  const { shown, getByLabelText } = preview([
    {
      linkId: "red",
      type: "choice",
      repeats: true,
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
    shownWhen("coded", {
      question: "red",
      operator: "=",
      answerCoding: { system: "http://example.org/colors", code: "red" },
    }),
    shownWhen("plain", {
      question: "red",
      operator: "=",
      answerCoding: { code: "red" },
    }),
  ]);
  const coded = getByLabelText("Red from system") as HTMLInputElement;
  const plain = getByLabelText("Red without system") as HTMLInputElement;
  fireEvent.click(plain);
  expect([
    isChecked(coded),
    isChecked(plain),
    shown("coded"),
    shown("plain"),
  ]).toEqual([false, true, false, true]);
  fireEvent.click(coded);
  expect([
    isChecked(coded),
    isChecked(plain),
    shown("coded"),
    shown("plain"),
  ]).toEqual([true, true, true, true]);
  fireEvent.click(plain);
  expect([
    isChecked(coded),
    isChecked(plain),
    shown("coded"),
    shown("plain"),
  ]).toEqual([true, false, true, false]);
});

it("keeps default follow-ups with semantic choices across reorder, removal, and explicit selection", () => {
  const { store, root, uid, getByRole } = preview([
    {
      linkId: "color-defaults",
      type: "choice",
      text: "Colors",
      repeats: true,
      answerOption: [
        {
          valueCoding: {
            system: "urn:colors-a",
            code: "red",
            display: "First red",
          },
          initialSelected: true,
        },
        {
          valueCoding: {
            system: "urn:colors-b",
            code: "red",
            display: "Second red",
          },
          initialSelected: true,
        },
      ],
      item: [{ linkId: "note-default", type: "string", text: "Follow-up" }],
    },
  ]);
  const notes = () =>
    within(root()).getAllByLabelText<HTMLInputElement>("Follow-up");
  const write = (index: number, value: string) =>
    fireEvent.change(at(notes(), index), { target: { value } });
  const values = () => notes().map((note) => note.value);
  write(0, "first note");
  write(1, "second note");

  act(() =>
    store.updateItem(uid("color-defaults"), (item) => {
      item.answerOption?.reverse();
    }),
  );
  expect(values()).toEqual(["second note", "first note"]);
  act(() =>
    store.updateItem(uid("color-defaults"), (item) => {
      item.answerOption?.shift();
    }),
  );
  expect(values()).toEqual(["first note"]);
  act(() =>
    store.updateItem(uid("color-defaults"), (item) => {
      const option = item.answerOption?.[0]?.valueCoding;
      if (option) option.display = "First red, revised";
    }),
  );
  expect(values()).toEqual(["first note"]);

  act(() =>
    store.updateItem(uid("color-defaults"), (item) => {
      item.answerOption?.push({
        valueCoding: {
          system: "urn:colors-b",
          code: "red",
          display: "Second red",
        },
      });
    }),
  );
  fireEvent.click(getByRole("checkbox", { name: "Second red" }));
  expect(values()).toEqual(["first note", ""]);
  write(1, "explicit second note");
  fireEvent.click(getByRole("checkbox", { name: "First red, revised" }));
  expect(values()).toEqual(["explicit second note"]);
});

it("keeps the number of a starting Quantity without declared units editable", () => {
  const { item, change } = preview([
    {
      linkId: "q",
      type: "quantity",
      initial: [{ valueQuantity: { value: 5 } }],
    },
  ]);
  const number = query(item("q"), "input[type=number]") as HTMLInputElement;
  expect([number.value, number.disabled]).toEqual(["5", false]);
  change(number, "6");
  expect([number.value, number.disabled]).toEqual(["6", false]);
});

it("follows an edit that changes only the digits of a condition", () => {
  const question = JSON.stringify({
    linkId: "a",
    type: "decimal",
    initial: [{ valueDecimal: 80 }],
  });
  const store = createEditorStore(
    `{"resourceType":"Questionnaire","status":"draft","item":[${question},{"linkId":"b","type":"string","text":"Details","enableWhen":[{"question":"a","operator":"=","answerDecimal":80.00000000000000001}]}]}`,
  );
  const { getByRole, container } = render(<AnvilEditor store={store} />);
  fireEvent.click(getByRole("button", { name: "Preview" }));
  const shown = () =>
    within(query(container, ".anvil-preview") as HTMLElement).queryByRole(
      "textbox",
      { name: "Details" },
    ) !== null;
  expect(shown()).toBe(false);
  act(() =>
    store.updateItem(at(store.getState().document.items, 1).uid, (item) => {
      const condition = item.enableWhen?.[0];
      if (condition) condition.answerDecimal = 80;
    }),
  );
  expect(shown()).toBe(true);
  act(() => store.undo());
  expect(shown()).toBe(false);
});

it("keeps the text of a string question that names a value set", () => {
  const store = createEditorStore({
    resourceType: "Questionnaire",
    status: "draft",
    contained: [
      {
        resourceType: "ValueSet",
        id: "colors",
        compose: { include: [{ system: "urn:c", concept: [{ code: "red" }] }] },
      },
    ],
    item: [
      {
        linkId: "color",
        type: "string",
        text: "Color",
        answerValueSet: "#colors",
      },
    ],
  });
  const { getByRole, container } = render(<AnvilEditor store={store} />);
  fireEvent.click(getByRole("button", { name: "Preview" }));
  const input = within(
    query(container, ".anvil-preview") as HTMLElement,
  ).getByRole<HTMLInputElement>("textbox", { name: "Color" });
  fireEvent.change(input, { target: { value: "red" } });
  expect(input.value).toBe("red");
});

it.each([undefined, "urn:units"])(
  "starts with the edited text of a unit with the system %s",
  (system) => {
    const unit = (display: string) => [
      { url: UNIT_OPTION_URL, valueCoding: { system, code: "scoop", display } },
    ];
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "q",
          type: "quantity",
          text: "Amount",
          extension: unit("small"),
          initial: [{ valueQuantity: { value: 2 } }],
        },
      ],
    });
    const renderPreviewResult = vi.fn((_context: PreviewResultContext) => null);
    const { getByRole } = render(
      <AnvilEditor store={store} renderPreviewResult={renderPreviewResult} />,
    );
    fireEvent.click(getByRole("button", { name: "Preview" }));
    const recorded = () => renderPreviewResult.mock.lastCall?.[0].items;
    const answer = (text: string) => [
      {
        linkId: "q",
        answer: [
          {
            valueQuantity: {
              value: 2,
              unit: text,
              ...(system && { system, code: "scoop" }),
            },
          },
        ],
      },
    ];
    expect(recorded()).toEqual(answer("small"));
    act(() =>
      store.updateItem(at(store.getState().document.items, 0).uid, (item) => {
        item.extension = unit("large");
      }),
    );
    expect(recorded()).toEqual(answer("large"));
  },
);

it("preserves the surviving source among identical selected options", () => {
  const { store, root, uid } = preview([
    {
      linkId: "same",
      type: "choice",
      text: "Repeated",
      repeats: true,
      answerOption: [
        { valueString: "same", initialSelected: true },
        { valueString: "same", initialSelected: true },
      ],
      item: [
        {
          linkId: "duplicate-note",
          type: "string",
          text: "Duplicate follow-up",
        },
      ],
    },
  ]);
  const notes = () =>
    within(root()).getAllByLabelText<HTMLInputElement>("Duplicate follow-up");
  fireEvent.change(at(notes(), 0), { target: { value: "first" } });
  fireEvent.change(at(notes(), 1), { target: { value: "second" } });
  act(() =>
    store.updateItem(uid("same"), (item) => {
      item.answerOption?.shift();
    }),
  );
  expect(notes().map((note) => note.value)).toEqual(["second"]);
});

it("does not automatically select one of two Arabic autocomplete labels", () => {
  const translation = (text: string) => ({
    extension: [
      {
        url: "http://hl7.org/fhir/StructureDefinition/translation",
        extension: [
          { url: "lang", valueCode: "ar" },
          { url: "content", valueString: text },
        ],
      },
    ],
  });
  const { store, input, change, shown, getByRole } = preview(
    [
      {
        linkId: "autocomplete",
        type: "choice",
        text: "Color",
        extension: [itemControl("autocomplete")],
        answerOption: [
          {
            valueCoding: {
              system: "urn:colors-a",
              code: "red",
              display: "Crimson",
              _display: translation("أحمر"),
            },
          },
          {
            valueCoding: {
              system: "urn:colors-b",
              code: "r",
              display: "Red",
              _display: translation("أحمر"),
            },
          },
        ],
      },
      shownWhen("branch-a", {
        question: "autocomplete",
        operator: "=",
        answerCoding: { system: "urn:colors-a", code: "red" },
      }),
      shownWhen("branch-b", {
        question: "autocomplete",
        operator: "=",
        answerCoding: { system: "urn:colors-b", code: "r" },
      }),
    ],
    { standard: true, extra: { language: "en" } },
  );
  act(() => store.setLanguage("ar"));
  const combo = input("autocomplete");
  act(() => combo.focus());
  change(combo, "أحمر");
  expect([shown("branch-a"), shown("branch-b")]).toEqual([false, false]);
  const optionA = getByRole("option", { name: "أحمر (red, urn:colors-a)" });
  const optionB = getByRole("option", { name: "أحمر (r, urn:colors-b)" });
  fireEvent.keyDown(combo, { key: "ArrowUp" });
  expect(combo.getAttribute("aria-activedescendant")).toBe(optionB.id);
  fireEvent.keyDown(combo, { key: "ArrowUp" });
  expect(combo.getAttribute("aria-activedescendant")).toBe(optionA.id);
  fireEvent.keyDown(combo, { key: "ArrowDown" });
  expect(combo.getAttribute("aria-activedescendant")).toBe(optionB.id);
  fireEvent.keyDown(combo, { key: "Enter" });
  expect([shown("branch-a"), shown("branch-b")]).toEqual([false, true]);
  const selectedLabel = combo.value;
  change(combo, "أحمر");
  expect(combo.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(combo, { key: "ArrowDown" });
  expect(combo.getAttribute("aria-activedescendant")).toBe(
    getByRole("option", { name: "أحمر (red, urn:colors-a)" }).id,
  );
  fireEvent.keyDown(combo, { key: "Escape" });
  expect(combo.getAttribute("aria-expanded")).toBe("false");
  expect(combo.hasAttribute("aria-activedescendant")).toBe(false);
  expect(document.activeElement).toBe(combo);
  expect(combo.value).toBe(selectedLabel);
  expect([shown("branch-a"), shown("branch-b")]).toEqual([false, true]);
  change(combo, "أحمر");
  fireEvent.click(getByRole("option", { name: "أحمر (red, urn:colors-a)" }));
  expect([shown("branch-a"), shown("branch-b")]).toEqual([true, false]);
});

it("reserves authored option labels before adding autocomplete discriminators", () => {
  const qualified = "Red (x, urn:s)";
  const authored = [`${qualified} (Option 1)`, `${qualified} (Option 2)`];
  const choices = [
    { system: "urn:s", code: "x", display: "Red" },
    { system: "urn:s", code: "y", display: "Red" },
    { system: "urn:other", code: "z", display: qualified },
    { system: "urn:other", code: "u", display: authored[0] },
    { system: "urn:other", code: "v", display: authored[1] },
  ];
  const { input, change, shown, getByRole, getAllByRole } = preview(
    [
      {
        linkId: "red",
        type: "choice",
        text: "Color",
        extension: [itemControl("autocomplete")],
        answerOption: choices.map((valueCoding) => ({ valueCoding })),
      },
      ...choices.map(({ system, code }) =>
        shownWhen(`branch-${code}`, {
          question: "red",
          operator: "=",
          answerCoding: { system, code },
        }),
      ),
    ],
    { standard: true },
  );

  const combo = input("red");
  change(combo, "Red");
  for (const label of authored) {
    expect(getAllByRole("option", { name: label })).toHaveLength(1);
  }
  const names = [
    `${qualified} (Option 3)`,
    "Red (y, urn:s)",
    `${qualified} (Option 4)`,
    ...authored,
  ];
  for (const [index, name] of names.entries()) {
    change(combo, "Red");
    const option = getByRole("option", { name });
    expect(option.textContent).toBe(name);
    if (index === 0) {
      fireEvent.keyDown(combo, { key: "ArrowDown" });
      expect(combo.getAttribute("aria-activedescendant")).toBe(option.id);
      fireEvent.keyDown(combo, { key: "Enter" });
    } else {
      fireEvent.click(option);
    }
    expect(choices.map(({ code }) => shown(`branch-${code}`))).toEqual(
      choices.map((_, candidate) => candidate === index),
    );
  }
});
