//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  createRegistry,
  fromQuestionnaire,
  getExtensionValue,
  toQuestionnaire,
  validateQuestionnaire,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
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
  definePlugin,
  extensionField,
  standardExtensionsPlugin,
  type ItemFieldProps,
  defaultPlugins,
} from "../src";
import { defined } from "../src/assert";
import sample from "./fixtures/sample.json";
import { at, doNothing } from "./helpers";

const q = sample as unknown as Questionnaire;
const ACME_SYSTEM = "https://acme.example/fhir/CodeSystem/item-control";
const LABEL_URL = "https://acme.example/fhir/StructureDefinition/slider-label";

const CustomBadge = ({ item }: ItemFieldProps) => (
  <div data-testid="custom-badge">custom field for {item.linkId}</div>
);

const acmePlugin = definePlugin({
  id: "acme",
  sections: [{ id: "acme", label: "Acme options", order: 45, target: "item" }],
  itemControls: [
    {
      code: "mood-scale",
      system: ACME_SYSTEM,
      display: "Mood scale",
      appliesTo: ["integer", "choice"],
    },
  ],
  itemFields: [
    extensionField({
      id: "acme.sliderLabel",
      section: "acme",
      url: LABEL_URL,
      label: "Slider label",
      valueType: "String",
      appliesTo: ["integer"],
    }),
    {
      id: "acme.badge",
      section: "acme",
      component: CustomBadge,
      appliesTo: (item) => item.type === "choice",
    },
  ],
  itemTemplates: [
    {
      id: "acme.moodScale",
      label: "Mood scale",
      category: "Acme",
      create: ({ linkId }) => ({ linkId, type: "integer", text: "Mood" }),
      matches: (item) => item.text === "Mood",
    },
  ],
  validators: [
    (ctx) =>
      ctx.items
        .filter(
          (v) =>
            v.item.type === "integer" && !getExtensionValue(v.item, LABEL_URL),
        )
        .map((v) => ({
          severity: "warning" as const,
          code: "acme.label",
          message: "Integer without slider label",
          path: v.path,
          itemPath: v.itemPath,
        })),
  ],
});

afterEach(cleanup);

describe("plugin registry", () => {
  const registry = createRegistry([
    corePlugin,
    standardExtensionsPlugin,
    acmePlugin,
  ]);
  const doc = fromQuestionnaire(q);
  const cigarettes = at(at(doc.items, 0).children, 2).data;
  const mood = at(doc.items, 1).data;

  it("merges sections and fields from every plugin", () => {
    expect(registry.sectionsFor("item").map((s) => s.id)).toEqual([
      "general",
      "answers",
      "logic",
      "appearance",
      "acme",
      "constraints",
      "extensions",
      "advanced",
    ]);
    expect(registry.itemFieldsFor(cigarettes, doc).map((f) => f.id)).toContain(
      "acme.sliderLabel",
    );
    expect(registry.itemFieldsFor(mood, doc).map((f) => f.id)).not.toContain(
      "acme.sliderLabel",
    );
  });

  it("offers custom item controls only where they apply", () => {
    expect(registry.itemControlsFor(cigarettes).map((c) => c.code)).toEqual([
      "slider",
      "spinner",
      "mood-scale",
    ]);
    expect(
      registry
        .itemControlsFor({ linkId: "x", type: "date" })
        .map((c) => c.code),
    ).toEqual([]);
  });

  it("lets a later plugin replace a field by id", () => {
    const replaced = createRegistry([
      corePlugin,
      definePlugin({
        id: "x",
        itemFields: [
          { id: "core.prefix", section: "general", component: () => null },
        ],
      }),
    ]);
    expect(
      replaced.itemFields.filter((f) => f.id === "core.prefix"),
    ).toHaveLength(1);
    expect(
      defined(
        replaced.itemFields.find((f) => f.id === "core.prefix"),
        "the replaced prefix field",
      ).component,
    ).not.toBe(
      defined(
        corePlugin.itemFields?.find((f) => f.id === "core.prefix"),
        "the core prefix field",
      ).component,
    );
  });

  it("hides extensions that dedicated fields manage from the generic list", () => {
    const managed = registry.managedExtensionUrls("item");
    expect(managed.has(LABEL_URL)).toBe(true);
    expect(
      managed.has("http://hl7.org/fhir/StructureDefinition/minValue"),
    ).toBe(true);
  });

  it("labels items by the most specific matching template", () => {
    expect(registry.templateFor(cigarettes)?.id).toBe("std.slider");
    expect(
      registry.templateFor({ linkId: "m", type: "integer", text: "Mood" })?.id,
    ).toBe("acme.moodScale");
  });

  it("runs plugin validators", () => {
    const issues = validateQuestionnaire(q, {
      validators: registry.validators,
    });
    expect(
      issues.filter((i) => i.code === "acme.label").map((i) => i.source),
    ).toEqual(["acme"]);
  });

  it("rejects duplicate plugin ids", () => {
    expect(() => createRegistry([corePlugin, corePlugin])).toThrow(
      /registered twice/,
    );
  });
});

describe("<AnvilEditor> with a plugin", () => {
  it("renders plugin fields for the selected item and writes their extension", () => {
    const store = createEditorStore(q);
    const onChange = vi.fn();
    render(
      <AnvilEditor
        store={store}
        plugins={[...defaultPlugins, acmePlugin]}
        onChange={onChange}
      />,
    );
    const cigarettesUid = at(
      at(store.getState().document.items, 0).children,
      2,
    ).uid;
    act(() => store.select(cigarettesUid));

    const inspector = screen.getByRole("main", { name: "Properties" });
    expect(within(inspector).getByText("Acme options")).toBeTruthy();
    const input = within(inspector).getByLabelText("Slider label");
    fireEvent.change(input, { target: { value: "Cigarettes" } });

    const item = at(
      at(toQuestionnaire(store.getState().document).item, 0).item,
      2,
    );
    expect(getExtensionValue(item, LABEL_URL, "String")).toBe("Cigarettes");
    expect(onChange).toHaveBeenCalled();

    // The managed extension does not also show up in the generic "Other extensions" list.
    expect(within(inspector).queryByText(LABEL_URL)).toBeNull();
  });

  it("renders custom component fields and the custom item control", () => {
    const store = createEditorStore(q);
    render(
      <AnvilEditor store={store} plugins={[...defaultPlugins, acmePlugin]} />,
    );
    act(() => store.select(at(store.getState().document.items, 1).uid));
    expect(screen.getByTestId("custom-badge").textContent).toBe(
      "custom field for mood",
    );

    const control = screen.getByLabelText<HTMLSelectElement>("Item control");
    const option = defined(
      [...control.options].find((o) => o.text === "Mood scale"),
      "the Mood scale option",
    );
    fireEvent.change(control, { target: { value: option.value } });
    const item = at(toQuestionnaire(store.getState().document).item, 1);
    expect(item.extension?.[0]).toEqual({
      url: "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl",
      valueCodeableConcept: {
        coding: [
          { system: ACME_SYSTEM, code: "mood-scale", display: "Mood scale" },
        ],
      },
    });
  });

  it("keeps working when a plugin field crashes", () => {
    const broken = definePlugin({
      id: "broken",
      itemFields: [
        {
          id: "broken.field",
          section: "general",
          component: () => {
            throw new Error("kaboom");
          },
        },
      ],
    });
    const error = vi.spyOn(console, "error").mockImplementation(doNothing);
    const store = createEditorStore(q);
    render(<AnvilEditor store={store} plugins={[...defaultPlugins, broken]} />);
    act(() => store.select(at(store.getState().document.items, 1).uid));
    expect(screen.getByText(/failed to render: kaboom/)).toBeTruthy();
    expect(screen.getByLabelText("Link ID")).toBeTruthy();
    error.mockRestore();
  });
});
