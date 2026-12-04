//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import { createEditorStore } from "@schmiedmayerlab/anvil-core";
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
  defaultPlugins,
  definePlugin,
  extensionField,
} from "../src";

afterEach(cleanup);

const precise = "1.00000000000000001";
const resource =
  '{"resourceType":"Questionnaire","status":"draft","title":"Before"';

describe("exact FHIR JSON controls", () => {
  it("displays, applies and undoes raw JSON, including an unrelated precise value", () => {
    const original = `${resource},"unknown":${precise}}\r\n`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    expect(input.value).toContain(precise);
    fireEvent.change(input, {
      target: { value: input.value.replace("Before", "After") },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.text()).toBe(original.replace("Before", "After"));
    act(() => store.undo());
    expect(store.text()).toBe(original);
    expect(input.value).toContain("Before");
  });

  it("refreshes a token-only revision and rejects a raw draft opened on an older revision", () => {
    const original = `${resource},"unknown":${precise}}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    act(() =>
      store.updateRoot((draft) => {
        draft.unknown = 1;
      }),
    );
    expect(input.value).toBe(original.replace(precise, "1"));
    fireEvent.change(input, {
      target: { value: input.value.replace("Before", "Stale") },
    });
    act(() => store.undo());
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText(/Discard this draft/)).toBeTruthy();
    expect(store.text()).toBe(original);
  });

  it("notifies the host on same-document token edits, undo and redo", () => {
    const original = `${resource},"unknown":${precise}}`;
    const store = createEditorStore(original);
    const { document } = store.getState();
    const revisions: string[] = [];
    const onChange = vi.fn(() => {
      revisions.push(store.text());
    });
    render(<AnvilEditor store={store} onChange={onChange} />);
    act(() => store.setLanguage("en"));
    expect(onChange).not.toHaveBeenCalled();
    act(() =>
      store.updateRoot((draft) => {
        draft.unknown = 1;
      }),
    );
    expect(store.getState().document).toBe(document);
    act(() => store.undo());
    expect(store.getState().document).toBe(document);
    act(() => store.redo());
    const edited = original.replace(precise, "1");
    expect(revisions).toEqual([edited, original, edited]);
  });

  it("discards an exact draft when the host switches away and back at the same revision", () => {
    const original = `${resource},"unknown":${precise}}`;
    const first = createEditorStore(original);
    const second = createEditorStore(original.replace(precise, "1.0"));
    const view = render(<AnvilEditor store={first} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    fireEvent.change(input, {
      target: { value: input.value.replace("Before", "Abandoned") },
    });
    expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();
    view.rerender(<AnvilEditor store={second} />);
    expect(input.value).toContain("1.0");
    view.rerender(<AnvilEditor store={first} />);
    expect(input.value).toBe(original);
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  });

  it("preserves CRLF when editing a full paste over an LF source", () => {
    const original = `{\r\n"resourceType":"Questionnaire",\r\n"status":"draft","title":"Pasted","unknown":${precise}\r\n}\r\n`;
    const store = createEditorStore(`${resource}}\n`);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    input.select();
    fireEvent.paste(input, { clipboardData: { getData: () => original } });
    fireEvent.change(input, {
      target: { value: input.value.replace("Pasted", "Edited") },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.text()).toBe(original.replace("Pasted", "Edited"));
  });

  it("leaves the raw draft alone when a full paste has no plain text", () => {
    const original = `${resource}}\n`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    input.select();
    expect(
      fireEvent.paste(input, { clipboardData: { getData: () => "" } }),
    ).toBe(true);
    expect(input.value).toBe(original);
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  });

  it("keeps mixed LF and CRLF through edits to the same raw draft", () => {
    const original = `{\r\n"resourceType":"Questionnaire",\n"status":"draft",\r\n"title":"Before",\n"unknown":${precise}\r\n}\n`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    fireEvent.change(input, {
      target: { value: input.value.replace("Before", "After") },
    });
    fireEvent.change(input, {
      target: {
        value: input.value.replace('"status":"draft",', '"status":\n"draft",'),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.text()).toBe(
      original
        .replace("Before", "After")
        .replace('"status":"draft",', '"status":\r\n"draft",'),
    );
    act(() => store.undo());
    expect(store.text()).toBe(original);
  });

  it("preserves unchanged interior line endings in a partial multiline paste", () => {
    const original =
      '{\r\n"resourceType":"Questionnaire",\r\n"status":"draft",\r\n' +
      '"description":"Keep LF",\n"purpose":"Keep CRLF",\r\n"title":"Before"\n}\r\n';
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    const start = input.value.indexOf("draft");
    const end = input.value.indexOf("Before") + "Before".length;
    const paste =
      'active",\r\n"description":"Keep LF",\r\n"publisher":"New",\r\n' +
      '"purpose":"Keep CRLF",\r\n"title":"After';
    input.setSelectionRange(start, end);
    expect(
      fireEvent.paste(input, { clipboardData: { getData: () => paste } }),
    ).toBe(true);
    // jsdom does not apply the browser's default paste action.
    const pastedText = paste.replaceAll("\r\n", "\n");
    fireEvent.input(input, {
      target: {
        value:
          input.value.slice(0, start) + pastedText + input.value.slice(end),
        selectionEnd: start + pastedText.length,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.text()).toBe(
      original
        .replace("draft", "active")
        .replace('"purpose"', '"publisher":"New",\r\n"purpose"')
        .replace("Before", "After"),
    );
  });

  it("removes the selected newline when adjacent line endings differ", () => {
    const original =
      '{\r\n\n"resourceType":"Questionnaire",\r\n"status":"draft"\n}';
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    fireEvent.change(input, {
      target: {
        value: input.value.slice(0, 1) + input.value.slice(2),
        selectionStart: 1,
        selectionEnd: 1,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.text()).toBe(original.replace("\r\n", ""));
  });

  it.each([
    {
      name: "keeps the blank after purpose when the blank after title is deleted",
      source:
        '"title":"Old title",\r\n\n"description":"D",\r\n' +
        '"purpose":"P",\r\n\r\n"publisher":"Old publisher"',
      paste:
        'New title",\n"description":"D",\n"purpose":"P",\n\n"publisher":"New publisher',
      expected:
        '"title":"New title",\r\n"description":"D",\r\n' +
        '"purpose":"P",\r\n\r\n"publisher":"New publisher"',
    },
    {
      name: "keeps a blank line after changed text with a bare CR fallback",
      source:
        '"title":"Old title",\r"description":"D",\n\n"publisher":"Old publisher"',
      paste:
        'New title",\n"description":"New description",\n\n"publisher":"New publisher',
      expected:
        '"title":"New title",\r"description":"New description",\r\n\n"publisher":"New publisher"',
    },
    {
      name: "keeps an unchanged bare CR when inserting a blank line",
      source:
        '"title":"Old title",\n"description":"D",\r"purpose":"P",\n"publisher":"Old publisher"',
      paste:
        'New title",\n"description":"D",\n\n"purpose":"P",\n"publisher":"New publisher',
      expected:
        '"title":"New title",\n"description":"D",\r\r\n"purpose":"P",\n"publisher":"New publisher"',
    },
  ])("$name in a partial paste", ({ source, paste, expected }) => {
    const wrap = (body: string) =>
      `{\r\n"resourceType":"Questionnaire",\r\n"status":"draft",\r\n${body}\r\n}\r\n`;
    const store = createEditorStore(wrap(source));
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "JSON" }));
    const input =
      screen.getByLabelText<HTMLTextAreaElement>("Questionnaire JSON");
    const start = input.value.indexOf("Old title");
    const end = input.value.indexOf("Old publisher") + "Old publisher".length;
    const pasted = input.value.slice(0, start) + paste + input.value.slice(end);
    fireEvent.input(input, {
      target: { value: pasted, selectionEnd: start + paste.length },
    });
    expect(input.value).toBe(pasted);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(store.text()).toBe(wrap(expected));
    expect(store.text().replace(/\r\n?/g, "\n")).toBe(pasted);
  });

  it("copies the live Coding tokens when adding, retargeting and selecting a condition answer", () => {
    const first =
      '{"code":"a","display":"\\u0041","precision":1.00000000000000001}';
    const second =
      '{"code":"b","display":"\\u0042","precision":1.00000000000000002}';
    const third =
      '{"code":"c","display":"\\u0043","precision":1.00000000000000003}';
    const original = `${resource},"item":[{"linkId":"first","type":"choice","answerOption":[{"valueCoding":${first}}]},{"linkId":"text","type":"string"},{"linkId":"second","type":"choice","answerOption":[{"valueCoding":${second}},{"valueCoding":${third}}]},{"linkId":"dependent","text":"Dependent","type":"string"}]}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("treeitem", { name: /Dependent/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
    expect(store.text()).toContain(`"answerCoding":${first}`);
    fireEvent.change(screen.getByLabelText("Condition 1 question"), {
      target: { value: "text" },
    });
    fireEvent.change(screen.getByLabelText("Condition 1 question"), {
      target: { value: "second" },
    });
    expect(store.text()).toContain(`"answerCoding":${second}`);
    fireEvent.change(screen.getByLabelText("Answer"), {
      target: { value: "1" },
    });
    expect(store.text()).toContain(`"answerCoding":${third}`);
  });

  it("keeps a numeric extension unchanged until a representable option is selected", () => {
    const plugin = definePlugin({
      id: "exact-test",
      sections: [
        { id: "exact", label: "Exact test", order: 50, target: "item" },
      ],
      itemFields: [
        extensionField({
          id: "precise-option",
          section: "exact",
          label: "Precision",
          url: "https://example.org/precision",
          valueType: "Decimal",
          options: [
            { value: 2, label: "Two" },
            { value: precise, label: "Precise" },
            { value: 1.25, label: "One and a quarter" },
          ],
        }),
      ],
    });
    const original = `${resource},"item":[{"linkId":"note","text":"Note","type":"string","extension":[{"url":"https://example.org/precision","valueDecimal":2}]}]}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} plugins={[...defaultPlugins, plugin]} />);
    fireEvent.click(screen.getByRole("treeitem", { name: /Note/ }));
    const select = screen.getByLabelText<HTMLSelectElement>("Precision");
    fireEvent.change(select, { target: { value: precise } });
    expect(
      screen.getByText(/cannot be stored without losing precision/),
    ).toBeTruthy();
    expect(select.value).toBe("2");
    expect(store.text()).toBe(original);
    fireEvent.change(select, { target: { value: "1.25" } });
    expect(
      screen.queryByText(/cannot be stored without losing precision/),
    ).toBeNull();
    expect(store.text()).toBe(
      original.replace('"valueDecimal":2', '"valueDecimal":1.25'),
    );
  });

  it("rejects malformed object-backed raw extensions and accepts an empty draft coding list", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "note",
          text: "Note",
          type: "string",
          extension: [
            {
              url: "https://example.org/code",
              valueCodeableConcept: { coding: [{ code: "old" }] },
            },
          ],
        },
      ],
    });
    const { container } = render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("treeitem", { name: /Note/ }));
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    const input = container.querySelector(".anvil-extension textarea");
    if (!input) throw new Error("Expected a raw extension editor");
    const initial = store.getState().revision;
    for (const [value, message] of [
      ["null", "Extension must be a JSON object"],
      ['{"url":1}', "Extension.url must be a URI"],
      [
        '{"url":"https://example.org/code","valueCodeableConcept":{"coding":[null]}}',
        "Extension.valueCodeableConcept.coding must be an array of objects",
      ],
      [
        '{"url":"https://example.org/code","extension":[null]}',
        "Extension.extension[0] must be a JSON object",
      ],
      [
        '{"url":"https://example.org/code","valueString":false}',
        "Extension.valueString must be a string",
      ],
      [
        '{"url":"https://example.org/code","valueBoolean":"false"}',
        "Extension.valueBoolean must be a boolean",
      ],
      [
        '{"url":"https://example.org/code","valueDecimal":"1.25"}',
        "Extension.valueDecimal must be a number",
      ],
      [
        '{"url":"https://example.org/code","valueInteger":1.25}',
        "Extension.valueInteger must be a whole number",
      ],
      [
        '{"url":"https://example.org/code","valueString":"x","extension":[]}',
        "Extension must have a single value[x] or nested extensions",
      ],
      [
        '{"url":"https://example.org/code","extension":{}}',
        "Extension.extension must be an array",
      ],
    ] as const) {
      fireEvent.change(input, { target: { value } });
      expect(screen.getByText(message)).toBeTruthy();
      expect(store.getState().revision).toBe(initial);
    }
    fireEvent.change(input, {
      target: {
        value:
          '{"url":"https://example.org/code","valueCodeableConcept":{"coding":[]}}',
      },
    });
    expect(
      store.questionnaire().item?.[0]?.extension?.[0]?.valueCodeableConcept,
    ).toEqual({ coding: [] });
    expect(store.getState().revision).not.toBe(initial);
    for (const value of [
      '{"url":"https://example.org/code"}',
      '{"url":"https://example.org/code","extension":[{"url":"https://example.org/text","valueString":"x"},{"url":"https://example.org/flag","valueBoolean":true}]}',
      '{"url":"https://example.org/code","extension":[{"url":"https://example.org/mass","valueDecimal":1.25},{"url":"https://example.org/count","valueInteger":2}]}',
    ]) {
      fireEvent.change(input, { target: { value } });
      expect(store.questionnaire().item?.[0]?.extension?.[0]).toEqual(
        JSON.parse(value),
      );
    }
  });

  it("refuses to move an escaped Subject type and preserves it during an edit to the suffix", () => {
    const original = `${resource},"subjectType":["\\u0050atient","Organization"]}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    const input = screen.getByLabelText("Subject types");
    fireEvent.change(input, { target: { value: "Organization, Patient" } });
    expect(screen.getByRole("alert").textContent).toMatch(
      /exact primitive tokens/i,
    );
    expect(store.text()).toBe(original);
    fireEvent.change(input, { target: { value: "Patient, Practitioner" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(store.text()).toBe(original.replace("Organization", "Practitioner"));
    act(() => store.undo());
    expect(store.text()).toBe(original);
    // The same list with a trailing separator changes nothing.
    fireEvent.change(input, { target: { value: "Patient, Organization," } });
    expect(store.text()).toBe(original);
    expect(store.getHistory().redo).toHaveLength(1);
  });

  it("clears a questionnaire code field without rewriting its sibling metadata", () => {
    const original = `${resource},"code":[{"system":"https://example.org/codes","code":"old","display":"\\u0041","_display":{"extension":[{"url":"https://example.org/rank","valueDecimal":${precise}}]}}]}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    const input = screen.getByDisplayValue("old");
    fireEvent.change(input, { target: { value: "new" } });
    const edited = original.replace('"code":"old"', '"code":"new"');
    expect(store.text()).toBe(edited);
    fireEvent.change(input, { target: { value: "" } });
    expect(store.text()).toBe(original.replace('"code":"old",', ""));
  });

  it("edits and clears individual members of a registered quantity extension", () => {
    const url = "https://example.org/mass";
    const plugin = definePlugin({
      id: "quantity-extension",
      sections: [
        { id: "measures", label: "Measures", order: 50, target: "item" },
      ],
      itemFields: [
        extensionField({
          id: "mass",
          section: "measures",
          label: "Mass",
          url,
          valueType: "Quantity",
        }),
      ],
    });
    const original = `${resource},"item":[{"linkId":"measure","text":"Measure","type":"string","extension":[{"url":"${url}","valueQuantity":{"value":${precise},"unit":"kg"}}]}]}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} plugins={[...defaultPlugins, plugin]} />);
    fireEvent.click(screen.getByRole("treeitem", { name: /Measure/ }));
    fireEvent.change(screen.getByLabelText("Unit"), {
      target: { value: "kilograms" },
    });
    expect(store.text()).toBe(original.replace("kg", "kilograms"));
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "" } });
    expect(store.text()).toBe(original.replace(',"unit":"kg"', ""));
    fireEvent.change(screen.getByLabelText("Value"), { target: { value: "" } });
    expect(store.questionnaire().item?.[0]?.extension).toBeUndefined();
    act(() => store.undo());
    expect(store.text()).toBe(original);
  });

  it("edits a condition reference and leaves its imported display metadata intact", () => {
    const original = `${resource},"item":[{"linkId":"target","text":"Target","type":"reference"},{"linkId":"follow-up","text":"Follow-up","type":"boolean","enableWhen":[{"question":"target","operator":"=","answerReference":{"reference":"Patient/old","display":"\\u0041"}}]}]}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("treeitem", { name: /Follow-up/ }));
    fireEvent.change(screen.getByLabelText("Reference"), {
      target: { value: "Patient/new" },
    });
    expect(store.text()).toBe(original.replace("Patient/old", "Patient/new"));
    act(() => store.undo());
    expect(store.text()).toBe(original);
  });

  it("copies the exact item subtree from the outline menu", async () => {
    const item = `{"linkId":"note","text":"Note","type":"string","unknown":${precise},"escape":"\\u0041"}`;
    const store = createEditorStore(`${resource},"item":[${item}]}`);
    const writeText = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    vi.stubGlobal(
      "navigator",
      Object.assign(Object.create(window.navigator) as Navigator, {
        clipboard: { writeText },
      }),
    );
    try {
      render(<AnvilEditor store={store} />);
      fireEvent.contextMenu(screen.getByRole("treeitem", { name: /Note/ }));
      await act(async () => {
        fireEvent.click(screen.getByRole("menuitem", { name: "Copy as JSON" }));
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith(item);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("directs scoped raw Item JSON and extension edits to the full panel", () => {
    const original = `${resource},"item":[{"linkId":"note","text":"Note","type":"string","extension":[{"url":"example","valueCodeableConcept":{"unknown":${precise}}}]}]}`;
    const store = createEditorStore(original);
    render(<AnvilEditor store={store} />);
    fireEvent.click(screen.getByRole("treeitem", { name: /Note/ }));
    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(
      screen.getAllByText(/Edit this value in the full JSON panel/),
    ).toHaveLength(2);
    expect(store.text()).toBe(original);
  });

  it("rejects authored rounding and preserves untouched members of Reference, Coding, and Attachment", () => {
    const original = `${resource},"item":[{"linkId":"qty","text":"Mass","type":"quantity","initial":[{"valueQuantity":{"value":1.5,"unit":"kg"}}]},{"linkId":"ref","text":"Ref item","type":"reference","initial":[{"valueReference":{"reference":"Patient/1","display":"old","precise":${precise}}}]},{"linkId":"coding","text":"Code item","type":"choice","initial":[{"valueCoding":{"code":"old","display":"\\u0041","precise":${precise}}}]},{"linkId":"attachment","text":"Attachment item","type":"attachment","initial":[{"valueAttachment":{"title":"old","size":${precise},"url":"https:\\/\\/example.org"}}]}]}`;
    const store = createEditorStore(original);
    const { container } = render(<AnvilEditor store={store} />);
    const edit = (item: string, field: string, value: string) => {
      fireEvent.click(screen.getByRole("treeitem", { name: new RegExp(item) }));
      const initial = container.querySelector<HTMLElement>(
        '[data-flash-path$="/initial[0]"]',
      );
      if (!initial) throw new Error("Expected an initial value editor");
      fireEvent.change(within(initial).getByLabelText(field), {
        target: { value },
      });
    };
    edit("Mass", "Value", "1e309");
    expect(screen.getByText("Enter a finite number")).toBeTruthy();
    expect(store.text()).toBe(original);
    edit("Mass", "Value", precise);
    expect(screen.getByText(/This number would lose precision/)).toBeTruthy();
    expect(store.text()).toBe(original);
    edit("Ref item", "Display", "new reference");
    edit("Code item", "Code", "fresh code");
    edit("Attachment item", "Title", "new attachment");
    expect(store.text()).toBe(
      original
        .replace('"display":"old"', '"display":"new reference"')
        .replace('"code":"old"', '"code":"fresh code"')
        .replace('"title":"old"', '"title":"new attachment"'),
    );
  });
});
