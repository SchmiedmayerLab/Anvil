//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { type Coding } from "@schmiedmayerlab/anvil-core";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { Plus } from "lucide-react";
import { Button, CodingInput } from "../src";
import { query } from "./helpers";

afterEach(cleanup);

describe("controls for plugin fields", () => {
  it("renders buttons with only an icon or only a label", () => {
    const onClick = vi.fn();
    const { getAllByRole } = render(
      <>
        <Button icon={Plus} size="sm" aria-label="Add" onClick={onClick} />
        <Button variant="primary">Save</Button>
        <Button icon={Plus}>Add item</Button>
      </>,
    );
    const [iconOnly, labelOnly, both] = getAllByRole("button");
    expect(iconOnly?.querySelector("svg")?.getAttribute("width")).toBe("14");
    expect(iconOnly?.querySelector("span")).toBeNull();
    expect(labelOnly?.querySelector("svg")).toBeNull();
    expect(labelOnly?.className).toBe(
      "anvil-btn anvil-btn-primary anvil-btn-md",
    );
    expect(both?.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(both?.textContent).toBe("Add item");
    fireEvent.click(query(document.body, '[aria-label="Add"]'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders a compact coding input", () => {
    const changes: Array<Coding | undefined> = [];
    const { container, getByLabelText } = render(
      <CodingInput
        compact
        value={{ code: "a" }}
        onChange={(v) => changes.push(v)}
      />,
    );
    expect(query(container, ".anvil-coding").className).toBe(
      "anvil-coding anvil-coding-compact",
    );
    fireEvent.change(getByLabelText("Code"), { target: { value: "" } });
    expect(changes).toEqual([undefined]);
  });
});
