//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  AnvilEditor,
  corePlugin,
  createEditorStore,
  createRegistry,
  definePlugin,
  ITEM_CONTROL_SYSTEM,
  STANDARD_EXTENSIONS,
  standardExtensionsPlugin,
  toQuestionnaire,
  validateQuestionnaire,
  walkItems,
  type EditorStore,
  type Extension,
  type Questionnaire,
  type QuestionnaireItem,
  type ValidationIssue,
} from "../src";
import { defined } from "../src/assert";
import { at, query } from "./helpers";

afterEach(cleanup);

const UCUM = "http://unitsofmeasure.org";
const CUSTOM_SYSTEM = "https://example.org/fhir/CodeSystem/controls";

const questionnaire = (
  item: QuestionnaireItem[],
  extra: Partial<Questionnaire> = {},
): Questionnaire => ({
  resourceType: "Questionnaire",
  status: "draft",
  ...extra,
  item,
});

const control = (code?: string, system?: string): Extension => ({
  url: STANDARD_EXTENSIONS.itemControl,
  valueCodeableConcept: {
    coding: [{ ...(system ? { system } : {}), ...(code ? { code } : {}) }],
  },
});

const unitOption = (valueCoding?: Record<string, unknown>): Extension => ({
  url: STANDARD_EXTENSIONS.unitOption,
  ...(valueCoding ? { valueCoding } : {}),
});

const unitValueSet = (ref: string): Extension => ({
  url: STANDARD_EXTENSIONS.unitValueSet,
  valueCanonical: ref,
});

const customControls = definePlugin({
  id: "custom-controls",
  itemControls: [
    {
      code: "stars",
      system: CUSTOM_SYSTEM,
      display: "Stars",
      appliesTo: (item) => item.type === "integer",
    },
  ],
  questionnaireFields: [
    { id: "custom.always", section: "general", component: () => null },
    {
      id: "custom.titled",
      section: "general",
      component: () => null,
      appliesTo: (data) => typeof data.title === "string",
    },
  ],
});

const registry = createRegistry([
  corePlugin,
  standardExtensionsPlugin,
  customControls,
]);

const validate = (...items: QuestionnaireItem[]): ValidationIssue[] =>
  validateQuestionnaire(questionnaire(items), {
    validators: registry.validators,
  });

const found = (issues: readonly ValidationIssue[], prefix: string): string[] =>
  issues
    .filter((i) => i.code.startsWith(prefix))
    .map((i) => `${i.code} ${i.path}`);

const uidOf = (store: EditorStore, linkId: string): string => {
  let uid: string | undefined;
  walkItems(store.getState().document.items, (i) => {
    if (i.data.linkId === linkId) uid = i.uid;
    return undefined;
  });
  return defined(uid, `the uid of ${linkId}`);
};

/** Renders the editor on `q` and selects the item `linkId`; returns the inspector. */
const inspect = (
  q: Questionnaire,
  linkId: string,
  plugins = [customControls],
) => {
  const store = createEditorStore(q);
  render(<AnvilEditor store={store} plugins={plugins} />);
  act(() => store.select(uidOf(store, linkId)));
  const inspector = screen.getByRole("main", { name: "Properties" });
  const item = (id = linkId) =>
    defined(
      toQuestionnaire(store.getState().document).item?.find(
        (i) => i.linkId === id,
      ),
      `item ${id}`,
    );
  return { store, inspector, item };
};

/** Renders the editor on `q` and opens the preview; returns a lookup for preview items. */
const preview = (q: Questionnaire) => {
  const store = createEditorStore(q);
  const utils = render(<AnvilEditor store={store} />);
  fireEvent.click(utils.getByRole("button", { name: "Preview" }));
  const root = query(utils.container, ".anvil-preview") as HTMLElement;
  const item = (linkId: string) =>
    query(
      root,
      `.anvil-pv-item[data-uid="${uidOf(store, linkId)}"]`,
    ) as HTMLElement;
  return { root, item, store };
};

const change = (element: Element, value: string) =>
  fireEvent.change(element, { target: { value } });

describe("standard extension validation", () => {
  it("checks the type and order of minimum and maximum values", () => {
    const issues = validate(
      {
        linkId: "text",
        type: "string",
        extension: [{ url: STANDARD_EXTENSIONS.minValue, valueInteger: 1 }],
      },
      {
        linkId: "wrong-type",
        type: "integer",
        extension: [{ url: STANDARD_EXTENSIONS.maxValue, valueDecimal: 1.5 }],
      },
      {
        linkId: "reversed",
        type: "integer",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueInteger: 9 },
          { url: STANDARD_EXTENSIONS.maxValue, valueInteger: 3 },
        ],
      },
      {
        linkId: "quantities",
        type: "quantity",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueQuantity: { value: 5 } },
          { url: STANDARD_EXTENSIONS.maxValue, valueQuantity: { value: 1 } },
        ],
      },
      {
        linkId: "ordered",
        type: "date",
        extension: [
          { url: STANDARD_EXTENSIONS.minValue, valueDate: "2020-01-01" },
          { url: STANDARD_EXTENSIONS.maxValue, valueDate: "2021-01-01" },
        ],
      },
    );
    expect(found(issues, "std.limit")).toEqual([
      "std.limit.type Questionnaire.item[0].extension[0]",
      "std.limit.type Questionnaire.item[1].extension[0]",
      "std.limit.order Questionnaire.item[2].extension[0]",
      "std.limit.order Questionnaire.item[3].extension[0]",
    ]);
    expect(
      issues.find(
        (i) => i.linkId === "wrong-type" && i.code === "std.limit.type",
      )?.message,
    ).toBe(
      "Maximum value must be valueInteger for an integer item, not valueDecimal",
    );
  });

  it("checks item controls and slider steps", () => {
    const issues = validate(
      { linkId: "unknown", type: "string", extension: [control("fancy")] },
      { linkId: "misfit", type: "string", extension: [control("slider")] },
      {
        linkId: "custom",
        type: "string",
        extension: [control("fancy", CUSTOM_SYSTEM)],
      },
      {
        linkId: "slider",
        type: "integer",
        extension: [
          control("slider"),
          { url: STANDARD_EXTENSIONS.sliderStepValue, valueInteger: 0 },
        ],
      },
      {
        linkId: "spinner",
        type: "integer",
        extension: [
          control("spinner", ITEM_CONTROL_SYSTEM),
          { url: STANDARD_EXTENSIONS.sliderStepValue, valueInteger: 2 },
        ],
      },
    );
    expect(found(issues, "std.itemControl")).toEqual([
      "std.itemControl.unknown Questionnaire.item[0].extension[0]",
      "std.itemControl.type Questionnaire.item[1].extension[0]",
    ]);
    expect(found(issues, "std.slider")).toEqual([
      "std.slider.step Questionnaire.item[3].extension[1]",
    ]);
  });

  it("checks units listed twice and the units of initial values", () => {
    const issues = validate(
      {
        linkId: "weight",
        type: "quantity",
        extension: [
          unitOption({ system: UCUM, code: "kg", display: "kilograms" }),
          unitOption({ system: UCUM, code: "kg" }),
          unitOption({ code: "[lb_av]" }),
        ],
        initial: [
          { valueQuantity: { value: 1, code: "kg", system: UCUM } },
          {
            valueQuantity: {
              value: 1,
              code: "kg",
              system: "https://other.example",
            },
          },
          { valueQuantity: { value: 1, code: "[lb_av]" } },
          { valueQuantity: { value: 1, unit: "kilograms" } },
          { valueQuantity: { value: 1, unit: "[lb_av]" } },
          { valueQuantity: { value: 1, unit: "stone" } },
          { valueQuantity: { value: 1 } },
          { valueString: "no quantity" },
          "not an initial" as never,
        ],
      },
      {
        linkId: "plain",
        type: "quantity",
        extension: [unitOption({ system: UCUM, code: "kg" })],
        initial: [{ valueQuantity: { value: 1, code: "kg" } }],
      },
    );
    expect(found(issues, "std.unit")).toEqual([
      "std.unitOption.duplicate Questionnaire.item[0].extension[1]",
      "std.unit.initial Questionnaire.item[0].initial[1]",
      "std.unit.initial Questionnaire.item[0].initial[5]",
    ]);
  });
});

describe("plugin registry lookups", () => {
  it("filters questionnaire fields, item controls and item fields", () => {
    const doc = createEditorStore(questionnaire([])).getState().document;
    expect(
      registry
        .questionnaireFieldsFor({ ...doc.data, title: "T" }, doc)
        .map((f) => f.id),
    ).toEqual(expect.arrayContaining(["custom.always", "custom.titled"]));
    expect(
      registry
        .questionnaireFieldsFor(
          { resourceType: "Questionnaire", status: "draft" },
          doc,
        )
        .map((f) => f.id),
    ).not.toContain("custom.titled");
    expect(
      registry
        .itemControlsFor({ linkId: "n", type: "integer" })
        .map((c) => c.code),
    ).toEqual(["slider", "spinner", "stars"]);
    expect(registry.findItemControl(undefined, "slider")?.display).toBe(
      "Slider",
    );
    expect(registry.findItemControl(CUSTOM_SYSTEM, "stars")?.display).toBe(
      "Stars",
    );
    expect(registry.findItemControl(CUSTOM_SYSTEM, "slider")).toBeUndefined();
    const fieldIds = (item: QuestionnaireItem) =>
      registry.itemFieldsFor(item, doc).map((f) => f.id);
    expect(fieldIds({ linkId: "d", type: "display" })).not.toContain(
      "core.code",
    );
    expect(
      fieldIds({ linkId: "d", type: "display", code: [{ code: "x" }] }),
    ).toContain("core.code");
  });
});

describe("item control field", () => {
  const select = (inspector: HTMLElement) =>
    within(inspector).getByLabelText<HTMLSelectElement>("Item control");
  const labels = (el: HTMLSelectElement) => [...el.options].map((o) => o.text);

  it("offers fitting controls, writes the chosen one and clears it", () => {
    const { inspector, item } = inspect(
      questionnaire([{ linkId: "n", type: "integer", text: "Count" }]),
      "n",
    );
    const picker = select(inspector);
    expect(labels(picker)).toEqual([
      "(renderer default)",
      "Slider",
      "Spinner",
      "Stars",
    ]);
    change(picker, `${CUSTOM_SYSTEM}|stars`);
    expect(item().extension).toEqual([
      {
        url: STANDARD_EXTENSIONS.itemControl,
        valueCodeableConcept: {
          coding: [{ system: CUSTOM_SYSTEM, code: "stars", display: "Stars" }],
        },
      },
    ]);
    change(select(inspector), `${ITEM_CONTROL_SYSTEM}|slider`);
    expect(item().extension?.[0]?.valueCodeableConcept).toEqual({
      coding: [
        { system: ITEM_CONTROL_SYSTEM, code: "slider", display: "Slider" },
      ],
    });
    change(select(inspector), "");
    expect(item().extension).toBeUndefined();
  });

  it("names the item type of a control that does not fit with its article", () => {
    const fitLabel = (type: "integer" | "url", code: string) => {
      const { inspector } = inspect(
        questionnaire([{ linkId: "q", type, extension: [control(code)] }]),
        "q",
      );
      const label = at(labels(select(inspector)), 1);
      cleanup();
      return label;
    };
    expect(fitLabel("integer", "check-box")).toBe(
      "Check-box (does not fit an integer item)",
    );
    expect(fitLabel("url", "slider")).toBe("Slider (does not fit a url item)");
  });

  it("keeps a current control that does not fit visible", () => {
    const { inspector } = inspect(
      questionnaire([
        { linkId: "known", type: "string", extension: [control("slider")] },
        {
          linkId: "foreign",
          type: "string",
          extension: [control("fancy", CUSTOM_SYSTEM)],
        },
        { linkId: "bare", type: "string", extension: [control("fancy")] },
      ]),
      "known",
    );
    expect(labels(select(inspector))[1]).toBe(
      "Slider (does not fit a string item)",
    );
    expect(
      within(inspector).getByText(
        "How a form renderer should display this item",
      ),
    ).toBeTruthy();
    cleanup();
    expect(
      labels(
        select(
          inspect(
            questionnaire([
              {
                linkId: "foreign",
                type: "string",
                extension: [control("fancy", CUSTOM_SYSTEM)],
              },
            ]),
            "foreign",
          ).inspector,
        ),
      )[1],
    ).toBe(`fancy (${CUSTOM_SYSTEM})`);
    cleanup();
    expect(
      labels(
        select(
          inspect(
            questionnaire([
              { linkId: "bare", type: "string", extension: [control("fancy")] },
            ]),
            "bare",
          ).inspector,
        ),
      )[1],
    ).toBe(`fancy (no system)`);
  });

  it("shows a control on an item no control fits, without a hint", () => {
    const { inspector } = inspect(
      questionnaire([{ linkId: "when", type: "date", extension: [control()] }]),
      "when",
    );
    const picker = select(inspector);
    expect(labels(picker)).toEqual([
      "(renderer default)",
      "no code (no system)",
    ]);
    expect(
      within(inspector).queryByText(
        "How a form renderer should display this item",
      ),
    ).toBeNull();
  });
});

describe("units field", () => {
  const weight = (extension: Extension[]): Questionnaire =>
    questionnaire([
      { linkId: "w", type: "quantity", text: "Weight", extension },
    ]);

  it("edits codes, displays, the shared system and removes units", () => {
    const { inspector, item } = inspect(
      weight([
        unitOption({ system: UCUM, code: "g" }),
        { url: STANDARD_EXTENSIONS.hidden, valueBoolean: false },
        unitOption(),
      ]),
      "w",
    );
    const code2 = within(inspector).getByLabelText("Unit 2 code");
    change(code2, "kg");
    expect(item().extension?.[2]).toEqual(
      unitOption({ code: "kg", display: "kg" }),
    );
    expect(
      within(inspector).getByLabelText<HTMLInputElement>("System").placeholder,
    ).toBe("(differs between units)");
    change(within(inspector).getByLabelText("System"), UCUM);
    expect(item().extension?.[2]).toEqual(
      unitOption({ system: UCUM, code: "kg", display: "kg" }),
    );
    change(within(inspector).getByLabelText("Unit 1 display"), "grams");
    change(within(inspector).getByLabelText("Unit 1 code"), "kg");
    expect(item().extension?.[0]).toEqual(
      unitOption({ system: UCUM, code: "kg", display: "grams" }),
    );
    change(within(inspector).getByLabelText("Unit 1 display"), "");
    change(within(inspector).getByLabelText("Unit 1 code"), "");
    expect(item().extension?.[0]).toEqual(unitOption({ system: UCUM }));
    change(within(inspector).getByLabelText("System"), "");
    expect(item().extension?.[0]).toEqual(unitOption({}));

    fireEvent.click(
      at(within(inspector).getAllByRole("button", { name: "Remove unit" }), 0),
    );
    expect(item().extension?.map((extension) => extension.url)).toEqual([
      STANDARD_EXTENSIONS.hidden,
      STANDARD_EXTENSIONS.unitOption,
    ]);
  });

  it("adds units with the shared system, or none when systems differ", () => {
    const { inspector, item } = inspect(
      weight([
        unitOption({ system: UCUM, code: "kg" }),
        unitOption({ system: "https://other.example", code: "st" }),
      ]),
      "w",
    );
    fireEvent.click(
      within(inspector).getByRole("button", { name: "Add unit" }),
    );
    expect(item().extension?.[2]).toEqual(unitOption({ code: "" }));
    cleanup();
    const single = inspect(
      weight([unitOption({ system: UCUM, code: "kg" })]),
      "w",
    );
    fireEvent.click(
      within(single.inspector).getByRole("button", { name: "Add unit" }),
    );
    expect(single.item().extension?.[1]).toEqual(
      unitOption({ system: UCUM, code: "" }),
    );
    fireEvent.click(
      at(
        within(single.inspector).getAllByRole("button", {
          name: "Remove unit",
        }),
        1,
      ),
    );
    fireEvent.click(
      within(single.inspector).getByRole("button", { name: "Remove unit" }),
    );
    expect(single.item().extension).toBeUndefined();
  });
});

describe("unit value set field", () => {
  const valueSet = {
    resourceType: "ValueSet",
    id: "weights",
    status: "active",
    compose: { include: [{ system: UCUM, concept: [{ code: "kg" }] }] },
  };

  it("picks, clears and creates a unit value set", () => {
    const { inspector, item, store } = inspect(
      questionnaire([{ linkId: "w", type: "quantity", text: "Weight" }], {
        contained: [valueSet],
      }),
      "w",
    );
    const picker = () =>
      within(inspector).getByLabelText<HTMLSelectElement>("Unit value set");
    expect(
      within(inspector).getByText(
        "Instead of listing units, take them from a value set",
      ),
    ).toBeTruthy();
    change(picker(), "#weights");
    expect(item().extension).toEqual([unitValueSet("#weights")]);
    expect(
      within(inspector).queryByText(
        "Instead of listing units, take them from a value set",
      ),
    ).toBeNull();
    change(picker(), "");
    expect(item().extension).toBeUndefined();

    change(picker(), "__new");
    expect(item().extension).toEqual([unitValueSet("#w-units")]);
    expect(at(store.getState().document.data.contained, 1)).toEqual({
      resourceType: "ValueSet",
      id: "w-units",
      status: "active",
      compose: { include: [{ system: UCUM, concept: [] }] },
    });
    expect(store.getHistory().undo[0]?.label).toBe(
      "Created a unit value set for “Weight”",
    );
  });

  it("names a created value set after the item even without a linkId", () => {
    const { inspector, store } = inspect(
      questionnaire([{ linkId: "", type: "quantity", text: "Weight" }]),
      "",
    );
    change(within(inspector).getByLabelText("Unit value set"), "__new");
    expect(at(store.getState().document.data.contained, 0)).toMatchObject({
      id: "item-units",
    });
  });

  it("shows issues of the unit value set and leaves other resources alone", () => {
    const { inspector } = inspect(
      questionnaire(
        [
          {
            linkId: "w",
            type: "quantity",
            text: "Weight",
            extension: [unitOption({ code: "kg" }), unitValueSet("#lib")],
          },
        ],
        { contained: [{ resourceType: "Library", id: "lib" }] },
      ),
      "w",
    );
    expect(
      within(inspector).getAllByText(
        "Use either a list of units or a unit value set, not both",
      ).length,
    ).toBeGreaterThan(0);
    expect(
      within(inspector).queryByText(
        "Instead of listing units, take them from a value set",
      ),
    ).toBeNull();
  });
});

describe("standard previews", () => {
  it("enters a quantity with one of several units", () => {
    const { item } = preview(
      questionnaire([
        {
          linkId: "w",
          type: "quantity",
          text: "Weight",
          extension: [
            unitOption({ system: UCUM, code: "kg", display: "kilograms" }),
            unitOption({ code: "[lb_av]" }),
          ],
        },
      ]),
    );
    const number = () =>
      query(item("w"), "input[type=number]") as HTMLInputElement;
    const unit = () =>
      within(item("w")).getByLabelText<HTMLSelectElement>("Unit");
    expect([...unit().options].map((o) => o.text)).toEqual([
      "kilograms",
      "[lb_av]",
    ]);
    change(unit(), "1");
    change(number(), "3");
    expect([number().value, unit().value]).toEqual(["3", "1"]);
    change(unit(), "0");
    expect([number().value, unit().value]).toEqual(["3", "0"]);
    change(number(), "");
    expect(number().value).toBe("");
  });

  it("shows a single unit next to the number", () => {
    const { item } = preview(
      questionnaire([
        {
          linkId: "w",
          type: "quantity",
          extension: [unitOption({ system: UCUM, code: "kg" })],
        },
      ]),
    );
    expect(query(item("w"), ".anvil-pv-unit").textContent).toBe("kg");
    change(query(item("w"), "input[type=number]"), "70");
    expect(
      (query(item("w"), "input[type=number]") as HTMLInputElement).value,
    ).toBe("70");
  });

  it("takes units from a contained unit value set", () => {
    const { item } = preview(
      questionnaire(
        [
          {
            linkId: "w",
            type: "quantity",
            extension: [unitValueSet("#weights")],
          },
        ],
        {
          contained: [
            {
              resourceType: "ValueSet",
              id: "weights",
              status: "active",
              compose: {
                include: [
                  {
                    system: UCUM,
                    concept: [
                      { code: "kg", display: "kilograms" },
                      { code: "g" },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ),
    );
    expect(
      [
        ...within(item("w")).getByLabelText<HTMLSelectElement>("Unit").options,
      ].map((o) => o.text),
    ).toEqual(["kilograms", "g"]);
  });

  it("renders sliders with their limits and step", () => {
    const { item } = preview(
      questionnaire([
        {
          linkId: "int",
          type: "integer",
          extension: [
            control("slider"),
            { url: STANDARD_EXTENSIONS.minValue, valueInteger: 1 },
            { url: STANDARD_EXTENSIONS.maxValue, valueInteger: 5 },
            { url: STANDARD_EXTENSIONS.sliderStepValue, valueInteger: 2 },
          ],
        },
        { linkId: "dec", type: "decimal", extension: [control("slider")] },
        { linkId: "whole", type: "integer", extension: [control("slider")] },
      ]),
    );
    const range = (linkId: string) =>
      query(item(linkId), "input[type=range]") as HTMLInputElement;
    expect([range("int").min, range("int").max, range("int").step]).toEqual([
      "1",
      "5",
      "2",
    ]);
    expect([range("dec").min, range("dec").max, range("dec").step]).toEqual([
      "0",
      "100",
      "0.1",
    ]);
    expect(range("whole").step).toBe("1");
    expect(query(item("int"), "output").textContent).toBe("–");
    change(range("int"), "3");
    expect(query(item("int"), "output").textContent).toBe("3");
    change(range("dec"), "0.5");
    expect(query(item("dec"), "output").textContent).toBe("0.5");
  });

  it("renders help display items and check boxes", () => {
    const { item, root } = preview(
      questionnaire([
        {
          linkId: "help",
          type: "display",
          text: "Help text",
          extension: [control("help")],
        },
        {
          linkId: "fly",
          type: "display",
          text: "Fly-over text",
          extension: [control("flyover")],
        },
        {
          linkId: "legal",
          type: "display",
          text: "Legal text",
          extension: [control("legal")],
        },
        {
          linkId: "plain",
          type: "display",
          text: "Plain text",
          extension: [control("prompt")],
        },
        {
          linkId: "boxes",
          type: "choice",
          extension: [
            control("check-box"),
            {
              url: STANDARD_EXTENSIONS.choiceOrientation,
              valueCode: "horizontal",
            },
          ],
          answerOption: [{ valueString: "a" }, { valueString: "b" }],
        },
        {
          linkId: "odd",
          type: "choice",
          extension: [
            {
              url: STANDARD_EXTENSIONS.choiceOrientation,
              valueCode: "diagonal",
            },
          ],
          answerOption: [{ valueString: "a" }],
        },
      ]),
    );
    expect(
      [...root.querySelectorAll(".anvil-pv-help")].map((p) =>
        p.textContent.trim(),
      ),
    ).toEqual(["Help text", "Fly-over text", "Legal text"]);
    expect(within(item("plain")).getByText("Plain text")).toBeTruthy();
    expect(item("boxes").querySelectorAll("input[type=checkbox]")).toHaveLength(
      2,
    );
    expect(item("odd").querySelectorAll("input[type=radio]")).toHaveLength(1);
  });
});
