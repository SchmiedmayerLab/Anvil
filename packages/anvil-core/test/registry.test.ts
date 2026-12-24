//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createRegistry,
  fromQuestionnaire,
  ITEM_CONTROL_SYSTEM,
  itemPathOf,
  type Plugin,
  type Views,
} from "../src";

/** Views of a UI layer that renders fields by name. */
interface NamedViews extends Views {
  itemField: string;
  questionnaireField: string;
  previewItem: string;
  icon: string;
}

const base: Plugin<NamedViews> = {
  id: "base",
  sections: [{ id: "general", label: "General", target: "item", order: 10 }],
  itemFields: [
    { id: "text", section: "general", order: 20, component: "TextInput" },
    { id: "linkId", section: "general", order: 10, component: "LinkIdInput" },
  ],
};

describe("plugin registry", () => {
  it("keeps the component type of the UI layer", () => {
    const registry = createRegistry([base]);
    const components: string[] = registry.itemFields.map(
      (field) => field.component,
    );
    expect(components).toEqual(["LinkIdInput", "TextInput"]);
  });

  it("lets a later plugin replace a field with the same id", () => {
    const override: Plugin<NamedViews> = {
      id: "override",
      itemFields: [
        { id: "text", section: "general", order: 20, component: "Markdown" },
      ],
    };
    const registry = createRegistry([base, override]);
    expect(registry.itemFields.map((field) => field.component)).toEqual([
      "LinkIdInput",
      "Markdown",
    ]);
  });

  it("rejects a plugin registered twice", () => {
    expect(() => createRegistry([base, base])).toThrow(/registered twice/);
  });

  it("withholds the types a plugin refuses for a questionnaire's root data", () => {
    const refusing: Plugin<NamedViews> = {
      id: "refusing",
      itemTemplates: (["reference", "string"] as const).map((type) => ({
        id: type,
        label: type,
        category: "Test",
        create: ({ linkId }) => ({ linkId, type }),
      })),
      refusesItemType: (type, root) =>
        type === "reference" && root.title === "Refused",
      refusesValueType: (type, root) =>
        type === "Reference" && root.title === "Refused",
    };
    const registry = createRegistry([base, refusing]);
    const offered = (title: string) => {
      const { root } = fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        title,
      });
      return [
        registry.offersItemType("reference", root),
        registry.offersItemType("string", root),
        registry.offersValueType("Reference", root),
        registry.offersValueType("String", root),
        registry.itemTemplatesFor(root).map(({ id }) => id),
      ];
    };
    expect(offered("Refused")).toEqual([false, true, false, true, ["string"]]);
    expect(offered("Other")).toEqual([
      true,
      true,
      true,
      true,
      ["reference", "string"],
    ]);
  });
});

describe("plugin registry lookups", () => {
  const CUSTOM = "https://example.org/controls";
  const lookups: Plugin<NamedViews> = {
    id: "lookups",
    sections: [
      { id: "about", label: "About", target: "questionnaire", order: 5 },
    ],
    itemFields: [
      {
        id: "code",
        section: "general",
        component: "CodeInput",
        extensionUrls: ["http://example.org/code"],
        appliesTo: (item) => item.type !== "display",
      },
    ],
    questionnaireFields: [
      { id: "always", section: "about", component: "Always" },
      {
        id: "titled",
        section: "about",
        component: "Titled",
        extensionUrls: ["http://example.org/title"],
        appliesTo: (data) => typeof data.title === "string",
      },
    ],
    itemTemplates: [
      {
        id: "any-number",
        label: "Number",
        create: ({ linkId }) => ({ linkId, type: "integer" }),
        matches: (item) => item.type === "integer",
      },
    ],
    itemControls: [
      { code: "slider", display: "Slider", appliesTo: ["integer"] },
      {
        code: "stars",
        system: CUSTOM,
        display: "Stars",
        appliesTo: (item) => item.type === "integer",
      },
    ],
    extensions: [{ url: "http://example.org/ext", label: "First label" }],
    validators: [() => []],
    previewRenderers: [
      {
        id: "numbers",
        matches: (item) => item.type === "integer",
        component: "NumberPreview",
      },
    ],
  };
  const later: Plugin<NamedViews> = {
    id: "later",
    itemTemplates: [
      {
        id: "small-number",
        label: "Small number",
        create: ({ linkId }) => ({ linkId, type: "integer", text: "Small" }),
        matches: (item) => item.type === "integer",
      },
    ],
    itemControls: [
      {
        code: "slider",
        system: ITEM_CONTROL_SYSTEM,
        display: "Better slider",
        appliesTo: ["integer", "decimal"],
      },
    ],
    extensions: [{ url: "http://example.org/ext", label: "Later label" }],
    previewRenderers: [
      {
        id: "all-numbers",
        matches: (item) => item.type === "integer" || item.type === "decimal",
        component: "AnyNumberPreview",
      },
    ],
  };
  const registry = createRegistry([base, lookups, later]);
  const document = fromQuestionnaire({
    resourceType: "Questionnaire",
    status: "draft",
  });
  const integer = { linkId: "n", type: "integer" as const };
  const decimal = { linkId: "d", type: "decimal" as const };

  it("lists sections by target and fields that apply", () => {
    expect(registry.sectionsFor("item").map((s) => s.id)).toEqual(["general"]);
    expect(registry.sectionsFor("questionnaire").map((s) => s.id)).toEqual([
      "about",
    ]);
    expect(registry.itemFieldsFor(integer, document).map((f) => f.id)).toEqual([
      "linkId",
      "text",
      "code",
    ]);
    expect(
      registry
        .itemFieldsFor({ linkId: "x", type: "display" }, document)
        .map((f) => f.id),
    ).toEqual(["linkId", "text"]);
    expect(
      registry
        .questionnaireFieldsFor({ ...document.root, title: "T" }, document)
        .map((f) => f.id),
    ).toEqual(["always", "titled"]);
    expect(
      registry.questionnaireFieldsFor(document.root, document).map((f) => f.id),
    ).toEqual(["always"]);
    expect([...registry.managedExtensionUrls("item")]).toEqual([
      "http://example.org/code",
    ]);
    expect([...registry.managedExtensionUrls("questionnaire")]).toEqual([
      "http://example.org/title",
    ]);
  });

  it("lets later plugins replace item controls, extensions, templates and preview renderers", () => {
    expect(registry.itemControlsFor(integer).map((c) => c.display)).toEqual([
      "Better slider",
      "Stars",
    ]);
    expect(registry.itemControlsFor(decimal).map((c) => c.display)).toEqual([
      "Better slider",
    ]);
    expect(registry.findItemControl(undefined, "slider")?.display).toBe(
      "Better slider",
    );
    expect(registry.findItemControl(CUSTOM, "stars")?.display).toBe("Stars");
    expect(registry.findItemControl(CUSTOM, "slider")).toBeUndefined();
    expect(registry.findItemControl(undefined, "stars")).toBeUndefined();
    expect(registry.extensions.get("http://example.org/ext")?.label).toBe(
      "Later label",
    );
    expect(registry.templateFor(integer)?.id).toBe("small-number");
    expect(registry.templateFor(decimal)).toBeUndefined();
    expect(registry.previewRendererFor(integer)?.id).toBe("all-numbers");
    expect(registry.previewRendererFor(decimal)?.id).toBe("all-numbers");
    expect(
      registry.previewRendererFor({ linkId: "s", type: "string" }),
    ).toBeUndefined();
    expect(registry.validators.map((v) => v.source)).toEqual(["lookups"]);
  });
});

describe("item paths of locations", () => {
  it("reads the item index path at the start of a location", () => {
    expect(itemPathOf("Questionnaire.item[0].item[2].enableWhen[1]")).toEqual([
      0, 2,
    ]);
    expect(itemPathOf("Questionnaire.item[3]")).toEqual([3]);
  });

  it("returns undefined outside items", () => {
    expect(itemPathOf("Questionnaire.title")).toBeUndefined();
    expect(itemPathOf("QuestionnaireResponse.item[0]")).toBeUndefined();
  });
});
