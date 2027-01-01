//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  createEditorStore,
  defaultValueFor,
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

  it.each([
    "answerOption",
    "enableWhen",
    "initial",
    "code",
    "extension",
    "modifierExtension",
  ])("shows and edits items whose %s list holds null", (element) => {
    const withNull = (linkId: string, entries: unknown[]) => ({
      linkId,
      type: "choice",
      text: linkId,
      [element]: entries,
    });
    const store = createEditorStore({
      ...q,
      item: [withNull("a", [null]), withNull("b", [null, null])],
    } as unknown as Questionnaire);
    const { container, queryByText, getAllByRole } = render(
      <AnvilEditor store={store} />,
    );
    for (const { uid } of store.getState().document.items) {
      act(() => {
        store.select(uid);
      });
      expect(queryByText(/failed to render/)).toBeNull();
    }
    for (const panel of ["Preview", "Flow", "JSON"]) {
      fireEvent.click(at(getAllByRole("button", { name: panel }), 0));
      expect(queryByText(/could not be shown/)).toBeNull();
    }
    fireEvent.change(query(container, "textarea"), {
      target: { value: "Edited" },
    });
    expect(at(store.getState().document.items, 1).data.text).toBe("Edited");
  });

  it("edits and removes the null entries of options and conditions", () => {
    const condition = {
      question: "a",
      operator: "exists",
      answerBoolean: true,
    };
    const store = createEditorStore({
      ...q,
      item: [
        {
          linkId: "a",
          type: "choice",
          text: "A",
          answerOption: [null, { valueString: "One" }, null],
        },
        {
          linkId: "b",
          type: "string",
          text: "B",
          enableWhen: [null, condition, null],
        },
      ],
    } as unknown as Questionnaire);
    const { getByLabelText, getAllByRole } = render(
      <AnvilEditor store={store} />,
    );
    const data = (index: number) =>
      at(store.getState().document.items, index).data;
    const uid = (index: number) =>
      at(store.getState().document.items, index).uid;

    act(() => {
      store.select(uid(0));
    });
    const options = [null, { valueString: "One" }, null];
    fireEvent.click(getByLabelText("Set the value of option 3"));
    expect(data(0).answerOption).toEqual([
      null,
      { valueString: "One" },
      { valueCoding: defaultValueFor("Coding") },
    ]);
    act(() => store.undo());
    expect(data(0).answerOption).toEqual(options);
    fireEvent.click(at(getAllByRole("button", { name: "Remove option" }), 0));
    expect(data(0).answerOption).toEqual(options.slice(1));
    // Renaming the link ID updates the one condition that refers to it.
    fireEvent.change(getByLabelText("Link ID"), { target: { value: "a2" } });
    fireEvent.blur(getByLabelText("Link ID"));
    const renamed = { ...condition, question: "a2" };
    expect(data(1).enableWhen).toEqual([null, renamed, null]);

    act(() => {
      store.select(uid(1));
    });
    fireEvent.click(getByLabelText("Duplicate (⌘D)"));
    expect(data(2).enableWhen).toEqual([null, renamed, null]);
    act(() => {
      store.select(uid(1));
    });
    fireEvent.change(getByLabelText("Condition 3 question"), {
      target: { value: "a2" },
    });
    expect(data(1).enableWhen).toEqual([
      null,
      renamed,
      expect.objectContaining({ question: "a2", operator: "=" }),
    ]);
    fireEvent.click(
      at(getAllByRole("button", { name: "Remove condition" }), 0),
    );
    expect(data(1).enableWhen).toHaveLength(2);
    act(() => {
      store.undo();
      store.undo();
    });
    expect(data(1).enableWhen).toEqual([null, renamed, null]);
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
