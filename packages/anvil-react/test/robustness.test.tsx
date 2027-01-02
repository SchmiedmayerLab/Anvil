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
  walkItems,
  type Questionnaire,
} from "@schmiedmayerlab/anvil-core";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { AnvilEditor } from "../src";
import { defined } from "../src/assert";
import { at, doNothing, query } from "./helpers";

afterEach(cleanup);

describe("<AnvilEditor>", () => {
  const q: Questionnaire = {
    resourceType: "Questionnaire",
    status: "draft",
    item: [
      { linkId: "x", type: "string", text: "X" },
      {
        linkId: "g",
        type: "group",
        text: "G",
        item: [{ linkId: "c1", type: "string", text: "C1" }],
      },
    ],
  };

  it("shows an item whose extension list holds null", () => {
    const store = createEditorStore({
      ...q,
      item: [
        {
          linkId: "n",
          type: "integer",
          text: "N",
          extension: [
            null,
            {
              url: "http://hl7.org/fhir/StructureDefinition/minValue",
              valueInteger: 5,
            },
            {
              url: "http://hl7.org/fhir/StructureDefinition/maxValue",
              valueInteger: 1,
            },
          ],
        },
      ],
    } as unknown as Questionnaire);
    const { container, queryByText } = render(<AnvilEditor store={store} />);
    act(() => {
      store.select(at(store.getState().document.items, 0).uid);
    });
    expect(queryByText(/failed to render/)).toBeNull();
    expect(container.textContent).toContain("Other extensions");
    act(() => {
      store.updateItem(at(store.getState().document.items, 0).uid, (data) => {
        data.extension = { url: "x" } as unknown as typeof data.extension;
      });
    });
    expect(queryByText(/failed to render/)).toBeNull();
  });

  it('drops "after" an expanded group as its first child', () => {
    const store = createEditorStore(q);
    const { container } = render(<AnvilEditor store={store} />);
    const uids = new Map<string, string>();
    walkItems(store.getState().document.items, (i) => {
      uids.set(i.data.linkId, i.uid);
      return undefined;
    });
    const uid = (linkId: string) =>
      defined(uids.get(linkId), `the uid of ${linkId}`);
    const row = (linkId: string) =>
      query(container, `.anvil-row-item[data-uid="${uid(linkId)}"]`);
    // jsdom has no layout, so every drop position resolves to "after".
    const dataTransfer = {
      setData: doNothing,
      getData: () => "",
      types: [] as string[],
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(row("x"), { dataTransfer });
    fireEvent.dragOver(row("g"), { dataTransfer });
    fireEvent.drop(row("g"), { dataTransfer });
    const out = toQuestionnaire(store.getState().document);
    const items = defined(out.item, "the items");
    expect(items.map((i) => i.linkId)).toEqual(["g"]);
    expect(
      defined(at(items, 0).item, "the group items").map((i) => i.linkId),
    ).toEqual(["x", "c1"]);
  });

  it("leaves ⌘Z alone outside the editor, with the focus nowhere and in text fields", () => {
    const store = createEditorStore(q);
    const host = document.createElement("input");
    document.body.append(host);
    const { getByLabelText, getByRole } = render(<AnvilEditor store={store} />);
    act(() => {
      store.updateRoot((d) => {
        d.title = "Changed";
      });
    });

    fireEvent.keyDown(host, { key: "z", metaKey: true });
    fireEvent.keyDown(getByLabelText("Title"), { key: "z", metaKey: true });
    expect(store.getState().document.root.title).toBe("Changed");

    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(store.getState().document.root.title).toBe("Changed");
    fireEvent.keyDown(getByRole("tree"), { key: "z", metaKey: true });
    expect(store.getState().document.root.title).toBeUndefined();
    host.remove();
  });
});
