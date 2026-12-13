//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createRegistry,
  prepareForExport,
  validateQuestionnaire,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { defaultPlugins } from "@schmiedmayerlab/anvil-react";
import example from "../src/examples/wellbeing-check-in.json";
import { appPlugins } from "../src/plugins";

const registry = createRegistry([...defaultPlugins, ...appPlugins]);

describe("the bundled example questionnaire", () => {
  it("has no errors or warnings with the app plugins", () => {
    const issues = validateQuestionnaire(example, {
      validators: registry.validators,
    });
    expect(issues.filter((i) => i.severity !== "info")).toEqual([]);
  });

  it("survives export unchanged", () => {
    expect(prepareForExport(example as unknown as Questionnaire)).toEqual(
      example,
    );
  });
});
