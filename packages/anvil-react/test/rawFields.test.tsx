//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  toQuestionnaire,
  type Questionnaire,
  type QuestionnaireItem,
} from "@schmiedmayerlab/anvil-core";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { AnvilEditor, defaultPlugins, definePlugin } from "../src";
import { defined } from "../src/assert";
import { at, query } from "./helpers";

afterEach(cleanup);

const url = (name: string) =>
  `https://example.org/fhir/StructureDefinition/${name}`;
const MIN_VALUE = "http://hl7.org/fhir/StructureDefinition/minValue";
const MAX_VALUE = "http://hl7.org/fhir/StructureDefinition/maxValue";

const plugin = definePlugin({
  id: "known",
  extensions: [
    { url: url("item-only"), label: "Item only", context: ["item"] },
    {
      url: url("root-only"),
      label: "Root only",
      context: ["questionnaire"],
      valueType: "Boolean",
    },
    { url: url("odd-type"), label: "Odd type", valueType: "Foo" },
    { url: url("anywhere"), label: "Anywhere", valueType: "Integer" },
  ],
});
const plugins = [...defaultPlugins, plugin];

const setup = (questionnaire: Questionnaire) => {
  const store = createEditorStore(questionnaire);
  const utils = render(<AnvilEditor store={store} plugins={plugins} />);
  const inspector = () => utils.getByRole("main", { name: "Properties" });
  const field = (id: string) =>
    defined(
      inspector().querySelector<HTMLElement>(`[data-field="${id}"]`),
      `the field ${id}`,
    );
  const exported = () => toQuestionnaire(store.getState().document);
  const item = () => at(exported().item, 0);
  const selectItem = () =>
    act(() => store.select(at(store.getState().document.items, 0).uid));
  const openSection = (label: string) =>
    fireEvent.click(within(inspector()).getByRole("button", { name: label }));
  return {
    ...utils,
    store,
    inspector,
    field,
    exported,
    item,
    selectItem,
    openSection,
  };
};

const change = (element: Element, value: string) =>
  fireEvent.change(element, { target: { value } });

describe("other extensions", () => {
  it("names the fields of extensions without a URL by their position", () => {
    const { selectItem, field } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "n",
          type: "integer",
          extension: [
            { url: url("anywhere"), valueInteger: 1 },
            {
              extension: [{ url: "inner", valueString: "v" }],
            } as unknown as NonNullable<QuestionnaireItem["extension"]>[0],
          ],
        },
      ],
    });
    selectItem();
    const list = within(field("core.extensions"));
    expect(list.getByText("(no url)")).toBeTruthy();
    expect(list.getByLabelText("Extension 2").tagName).toBe("TEXTAREA");
  });

  it("lists unmanaged extensions and edits their values", () => {
    const { selectItem, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "n",
          type: "integer",
          extension: [
            { url: MIN_VALUE, valueInteger: 0 },
            { url: url("anywhere"), valueInteger: 1 },
            { url: "", valueString: "anonymous" },
            {
              url: url("concept"),
              valueCodeableConcept: { coding: [{ code: "a" }] },
            },
            { url: url("odd"), valueInteger: 2, id: "with-id" },
          ],
        },
      ],
    });
    selectItem();
    const list = () => within(field("core.extensions"));
    expect(field("core.extensions").textContent).toContain(
      "1 more extension is edited by the fields above.",
    );
    expect(list().getByText("Anywhere")).toBeTruthy();
    expect(list().getByText("(no url)")).toBeTruthy();

    change(list().getByLabelText("Anywhere"), "7");
    expect(item().extension?.[1]).toEqual({
      url: url("anywhere"),
      valueInteger: 7,
    });
    change(list().getByLabelText("Extension 3"), "named");
    expect(item().extension?.[2]).toEqual({ url: "", valueString: "named" });

    // Extensions that are not a single simple value are edited as JSON.
    const cards = field("core.extensions").querySelectorAll(".anvil-extension");
    expect(cards).toHaveLength(4);
    const json = query(defined(cards[2], "the concept card"), "textarea");
    change(
      json,
      JSON.stringify({
        url: url("concept"),
        valueCodeableConcept: { text: "x" },
      }),
    );
    expect(item().extension?.[3]).toEqual({
      url: url("concept"),
      valueCodeableConcept: { text: "x" },
    });
    expect(query(defined(cards[3], "the odd card"), "textarea")).toBeTruthy();
  });

  it("removes extensions and the list when it is empty", () => {
    const { selectItem, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "n",
          type: "integer",
          extension: [
            { url: MIN_VALUE, valueInteger: 0 },
            { url: MAX_VALUE, valueInteger: 9 },
            { url: url("a"), valueString: "a" },
          ],
        },
        {
          linkId: "s",
          type: "string",
          extension: [{ url: url("b"), valueString: "b" }],
        },
      ],
    });
    selectItem();
    const list = () => within(field("core.extensions"));
    expect(field("core.extensions").textContent).toContain(
      "2 more extensions are edited by the fields above.",
    );
    fireEvent.click(list().getByRole("button", { name: "Remove extension" }));
    expect(item().extension?.map((entry) => entry.url)).toEqual([
      MIN_VALUE,
      MAX_VALUE,
    ]);
    expect(list().getByText("None")).toBeTruthy();
  });

  it("drops the extension list when its last entry is removed", () => {
    const { selectItem, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "s",
          type: "string",
          extension: [{ url: url("b"), valueString: "b" }],
        },
      ],
    });
    selectItem();
    fireEvent.click(
      within(field("core.extensions")).getByRole("button", {
        name: "Remove extension",
      }),
    );
    expect(item().extension).toBeUndefined();
  });

  it("adds extensions by URL or from the known ones", () => {
    const { selectItem, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "s",
          type: "string",
          extension: [{ url: url("anywhere"), valueInteger: 1 }],
        },
      ],
    });
    selectItem();
    const list = () => within(field("core.extensions"));
    const open = () =>
      fireEvent.click(list().getByRole("button", { name: "Add extension" }));
    const add = () => list().getByRole("button", { name: "Add" });

    open();
    fireEvent.click(list().getByRole("button", { name: "Cancel" }));
    expect(list().queryByLabelText("Extension URL")).toBeNull();

    open();
    const known = list().getByLabelText<HTMLSelectElement>("Known extensions");
    const labels = [...known.options].map((o) => o.text);
    expect(labels).toContain("Item only");
    expect(labels).toContain("Anywhere (already added)");
    expect(labels).not.toContain("Root only");
    expect(add()).toHaveProperty("disabled", true);
    change(list().getByLabelText("Extension URL"), "not a uri");
    expect(add()).toHaveProperty("disabled", true);

    change(known, url("item-only"));
    expect(list().getByLabelText<HTMLInputElement>("Extension URL").value).toBe(
      url("item-only"),
    );
    expect(list().getByLabelText<HTMLSelectElement>("Value type").value).toBe(
      "String",
    );
    fireEvent.click(add());
    expect(item().extension?.[1]).toEqual({
      url: url("item-only"),
      valueString: "",
    });

    // A value type the editor does not know starts out empty.
    open();
    change(list().getByLabelText("Known extensions"), url("odd-type"));
    fireEvent.click(add());
    expect(item().extension?.[2]).toEqual({
      url: url("odd-type"),
      valueFoo: "",
    });

    const addWithType = (name: string, type: string) => {
      open();
      change(list().getByLabelText("Extension URL"), url(name));
      // Choosing nothing keeps the current type.
      change(list().getByLabelText("Value type"), "");
      change(list().getByLabelText("Value type"), type);
      fireEvent.click(add());
    };
    addWithType("nested", "(nested extensions)");
    addWithType("concept", "CodeableConcept");
    addWithType("expression", "Expression");
    addWithType("quantity", "Quantity");
    expect(item().extension?.slice(3)).toEqual([
      { url: url("nested"), extension: [] },
      {
        url: url("concept"),
        valueCodeableConcept: { coding: [{ system: "", code: "" }] },
      },
      {
        url: url("expression"),
        valueExpression: { language: "text/fhirpath", expression: "" },
      },
      { url: url("quantity"), valueQuantity: { value: 0 } },
    ]);
  });

  it("adds questionnaire extensions from the ones known for the questionnaire", () => {
    const { field, exported } = setup({
      resourceType: "Questionnaire",
      status: "draft",
    });
    const list = () => within(field("core.q.extensions"));
    expect(list().getByText("None")).toBeTruthy();
    fireEvent.click(list().getByRole("button", { name: "Add extension" }));
    expect(list().queryByText("None")).toBeNull();
    const known = list().getByLabelText<HTMLSelectElement>("Known extensions");
    const labels = [...known.options].map((o) => o.text);
    expect(labels).toContain("Root only");
    expect(labels).not.toContain("Item only");
    change(known, url("root-only"));
    fireEvent.click(list().getByRole("button", { name: "Add" }));
    expect(exported().extension).toEqual([
      { url: url("root-only"), valueBoolean: true },
    ]);
    change(list().getByLabelText("Root only"), "false");
    expect(exported().extension).toEqual([
      { url: url("root-only"), valueBoolean: false },
    ]);
  });
});

describe("JSON fields", () => {
  it("applies item JSON when it is a valid item without nested items", () => {
    const { selectItem, openSection, field, item } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "q", type: "string", text: "Q" }],
    });
    selectItem();
    openSection("Advanced");
    const textarea = () => query(field("core.json"), "textarea");
    const error = () =>
      field("core.json").querySelector(".anvil-sev-error")?.textContent;
    change(textarea(), "[1]");
    expect(error()).toBe("The item must be a JSON object");
    change(textarea(), '{"linkId":"q","type":"group","item":[]}');
    expect(error()).toBe("Edit nested items in the outline, not here");
    change(textarea(), '{"linkId":5,"type":"string"}');
    expect(error()).toBe("item.linkId must be a string");
    change(textarea(), '{"linkId":"q","type":"string","text":"Edited"}');
    expect(error()).toBeUndefined();
    expect(item()).toEqual({ linkId: "q", type: "string", text: "Edited" });
  });

  it("labels the JSON and describes it by its one current problem", () => {
    const { selectItem, openSection, field } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "q", type: "string", text: "Q" }],
    });
    selectItem();
    openSection("Advanced");
    const textarea = query(field("core.json"), "textarea");
    const errors = () => [
      ...field("core.json").querySelectorAll(".anvil-sev-error"),
    ];
    expect(textarea.id).toBe(
      query(field("core.json"), "label").getAttribute("for"),
    );
    change(textarea, "[1]");
    change(textarea, "[1");
    expect(errors()).toHaveLength(1);
    expect(textarea.getAttribute("aria-describedby")).toBe(
      errors()[0]?.closest("[id]")?.id,
    );
    change(textarea, '{"linkId":"q","type":"string"}');
    expect(errors()).toHaveLength(0);
    expect(textarea.hasAttribute("aria-describedby")).toBe(false);
  });

  it("applies questionnaire JSON when it is a valid questionnaire root", () => {
    const { openSection, field, exported } = setup({
      resourceType: "Questionnaire",
      status: "draft",
      item: [{ linkId: "q", type: "string" }],
    });
    openSection("Advanced");
    const textarea = () => query(field("core.q.json"), "textarea");
    const error = () =>
      field("core.q.json").querySelector(".anvil-sev-error")?.textContent;
    change(textarea(), "3");
    expect(error()).toBe("The questionnaire must be a JSON object");
    change(textarea(), '{"resourceType":"Questionnaire","item":[]}');
    expect(error()).toBe("Edit items in the outline, not here");
    change(textarea(), '{"resourceType":"Patient"}');
    expect(error()).toBe('resourceType must stay "Questionnaire"');
    change(textarea(), '{"resourceType":"Questionnaire","title":5}');
    expect(error()).toBe("Questionnaire.title must be a string");
    change(
      textarea(),
      '{"resourceType":"Questionnaire","status":"active","title":"New"}',
    );
    expect(error()).toBeUndefined();
    expect(exported()).toMatchObject({
      resourceType: "Questionnaire",
      status: "active",
      title: "New",
      item: [{ linkId: "q", type: "string" }],
    });
  });
});
