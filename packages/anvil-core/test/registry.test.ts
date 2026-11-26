//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { createRegistry, itemPathOf, type Plugin, type Views } from "../src";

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
