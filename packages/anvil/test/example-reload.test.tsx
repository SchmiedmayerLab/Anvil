// @vitest-environment jsdom

//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { act } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../src/App";

it("loads the bundled example over a saved draft and lets the user undo", () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem(
    "anvil:document",
    JSON.stringify({
      resourceType: "Questionnaire",
      status: "draft",
      title: "Saved draft",
    }),
  );
  const click = (label: string) => {
    const button = [...container.querySelectorAll("button")].find(
      (element) =>
        (element.getAttribute("aria-label") ?? element.textContent.trim()) ===
        label,
    );
    if (!button) throw new Error(`Missing button: ${label}`);
    act(() => {
      button.click();
    });
  };

  try {
    act(() => {
      root.render(<App />);
    });
    expect(container.textContent).toContain("Saved draft");
    click("Example");
    expect(container.textContent).toContain("Wellbeing check-in");
    click("Undo (⌘Z)");
    expect(container.textContent).toContain("Saved draft");
  } finally {
    act(() => {
      root.unmount();
    });
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
