//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  AnvilEditor,
  defaultPlugins,
  definePlugin,
  type PreviewItemProps,
} from "../src";

afterEach(cleanup);

/** Counts how often each counted item renders its preview control. */
const renders = new Map<string, number>();
const CountedControl = ({ item }: PreviewItemProps) => {
  renders.set(item.linkId, (renders.get(item.linkId) ?? 0) + 1);
  return <span>{item.linkId}</span>;
};
const counting = definePlugin({
  id: "counting",
  previewRenderers: [
    {
      id: "counting.control",
      matches: (item) => item.linkId.startsWith("count"),
      component: CountedControl,
    },
  ],
});

const questionnaire: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  item: [
    { linkId: "consent", type: "boolean", text: "Consent?" },
    {
      linkId: "count-dependent",
      type: "string",
      text: "Shown after consent",
      enableWhen: [{ question: "consent", operator: "=", answerBoolean: true }],
    },
    ...Array.from({ length: 50 }, (_, i) => ({
      linkId: `count-${i}`,
      type: "string" as const,
      text: `Question ${i}`,
    })),
  ],
};

describe("preview rendering", () => {
  it("re-renders only the answered item and the items its answer affects", () => {
    render(
      <AnvilEditor
        store={createEditorStore(questionnaire)}
        plugins={[...defaultPlugins, counting]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(renders.get("count-0")).toBeGreaterThan(0);
    expect(renders.has("count-dependent")).toBe(false);
    renders.clear();

    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));

    expect([...renders]).toEqual([["count-dependent", 1]]);
    renders.clear();

    fireEvent.click(screen.getByRole("radio", { name: "No" }));

    expect([...renders]).toEqual([]);
  });
});
