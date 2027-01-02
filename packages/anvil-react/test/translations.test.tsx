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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { AnvilEditor, type AnvilEditorProps } from "../src";
import { at } from "./helpers";

afterEach(cleanup);

/** The text of every element that describes `element`. */
const described = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent)
    .join(" | ");

const translation = (lang: string, content: string) => ({
  url: "http://hl7.org/fhir/StructureDefinition/translation",
  extension: [
    { url: "lang", valueCode: lang },
    { url: "content", valueString: content },
  ],
});

const saved: Questionnaire = {
  resourceType: "Questionnaire",
  status: "draft",
  language: "en",
  title: "Check-in",
  _title: { extension: [translation("de", "Befragung")] },
  item: [
    {
      linkId: "drink",
      type: "choice",
      text: "What did you drink?",
      answerOption: [
        {
          valueCoding: {
            system: "https://example.org",
            code: "tea",
            display: "Tea",
          },
        },
      ],
    },
    { linkId: "note", type: "string", text: "Anything else?" },
  ],
};

const savedText = `${JSON.stringify(saved, null, 2)}\n`;

const mount = (props: Partial<AnvilEditorProps> = {}, text = savedText) => {
  const store = createEditorStore(text);
  render(<AnvilEditor store={store} {...props} />);
  fireEvent.click(
    screen.getByRole("button", {
      name: props.uiLocale === "de" ? "Übersetzungen" : "Translations",
    }),
  );
  return store;
};

describe("translation view", () => {
  it("edits a translation next to its source and keeps the edit undoable", () => {
    const store = mount();
    fireEvent.change(screen.getByLabelText("Translation language"), {
      target: { value: "de" },
    });
    expect(store.getState().language).toBe("de");
    const rows = screen.getByRole("list", { name: "Texts in en and de" });
    expect(within(rows).getByText("What did you drink?")).toHaveProperty(
      "lang",
      "en",
    );
    const field = within(rows).getByRole("textbox", {
      name: "drink Text in de",
    });
    expect(
      within(rows).getByRole("textbox", {
        name: "drink Answer option tea in de",
      }),
    ).toBeTruthy();
    expect(field).toHaveProperty("value", "");
    expect(field.getAttribute("lang")).toBe("de");
    expect(described(field)).toBe("What did you drink? | No de text");

    fireEvent.change(field, { target: { value: "Was haben Sie getrunken?" } });
    expect(store.text()).toContain('"valueString": "Was haben Sie getrunken?"');
    expect(screen.getByText("2 of 4 translated")).toBeTruthy();
    store.undo();
    expect(store.text()).toBe(savedText);
  });

  it("keeps a text whose JSON element has a wrong type and says how to repair it", () => {
    const text = `${JSON.stringify(
      {
        ...saved,
        item: [
          {
            linkId: "note",
            type: "string",
            text: "Anything else?",
            _text: [{ extension: [{ url: "urn:keep", valueString: "Keep" }] }],
          },
        ],
      },
      null,
      2,
    )}\n`;
    mount({}, text);
    fireEvent.change(screen.getByLabelText("Translation language"), {
      target: { value: "de" },
    });
    const field = screen.getByRole("textbox", { name: "note Text in de" });
    expect(field).toHaveProperty("disabled", true);
    expect(described(field)).toBe(
      "Anything else? | The JSON element of this text has a wrong type. Repair it in the JSON to translate the text. No de text",
    );
  });

  it("asks for a source language that is no string and keeps the translations", () => {
    const text = `${JSON.stringify(
      {
        ...saved,
        language: 23,
        _title: {
          extension: [translation("fr", "Titre"), translation("de", "Titel")],
        },
      },
      null,
      2,
    )}\n`;
    mount({ baseline: text }, text);
    expect(
      screen.getByText(
        "The source language is not a language tag. Set it again; the translations stay as they are.",
      ),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Source language"), {
      target: { value: "en" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(
      within(screen.getByLabelText("Translation language"))
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["English (en)", "German (de)", "French (fr)"]);
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    expect(
      screen.getByText("Changed language of the questionnaire."),
    ).toBeTruthy();
  });

  it("keeps rows that lacked a translation while the filter is on", () => {
    mount();
    fireEvent.change(screen.getByLabelText("Translation language"), {
      target: { value: "de" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Only texts without a de translation",
      }),
    );
    const rows = screen.getByRole("list", { name: "Texts in en and de" });
    expect(within(rows).queryByText("Check-in")).toBeNull();
    const note = within(rows).getByRole("textbox", { name: "note Text in de" });
    fireEvent.change(note, { target: { value: "Sonst noch etwas?" } });
    expect(
      within(rows).getByRole("textbox", { name: "note Text in de" }),
    ).toBeTruthy();
  });

  it("adds a language with a valid, new tag and removes it after confirmation", async () => {
    const store = mount({
      validateLanguage: (tag) => (tag === "fr" ? "Not offered" : undefined),
    });
    const input = screen.getByLabelText("Add a language");
    const add = screen.getByRole("button", { name: "Add" });
    fireEvent.change(input, { target: { value: "DE" } });
    expect(screen.getByText("Write it as de.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "de" } });
    expect(
      screen.getByText("The questionnaire already has this language."),
    ).toBeTruthy();
    fireEvent.change(input, { target: { value: "fr" } });
    expect(screen.getByText("Not offered")).toBeTruthy();
    expect(add).toHaveProperty("disabled", true);
    fireEvent.change(input, { target: { value: "ar" } });
    fireEvent.click(add);
    expect(store.getState().language).toBe("ar");
    const field = screen.getByRole("textbox", { name: "drink Text in ar" });
    expect(field.getAttribute("dir")).toBe("rtl");

    fireEvent.click(screen.getByRole("button", { name: "Remove de" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Remove de" })).toBeNull();
    });
    expect(store.text()).not.toContain("Befragung");
    store.undo();
    expect(store.text()).toBe(savedText);
  });

  it("removes a language without translations without asking", () => {
    const store = mount();
    fireEvent.change(screen.getByLabelText("Add a language"), {
      target: { value: "fr" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove fr" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove fr" })).toBeNull();
    expect(store.getState().canUndo).toBe(false);
  });

  it("asks before removing a language whose only translation is on a hidden item", async () => {
    const text = `${JSON.stringify(
      {
        ...saved,
        _title: undefined,
        item: [
          {
            linkId: "h",
            type: "string",
            text: "Hidden",
            _text: { extension: [translation("de", "Versteckt")] },
            extension: [
              {
                url: "http://hl7.org/fhir/StructureDefinition/questionnaire-hidden",
                valueBoolean: true,
              },
            ],
          },
        ],
      },
      null,
      2,
    )}\n`;
    const store = mount({}, text);
    fireEvent.change(screen.getByLabelText("Add a language"), {
      target: { value: "de" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove de" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(store.text()).not.toContain("Versteckt");
    });
  });

  it("keeps the translations of a questionnaire loaded while a removal is asked", async () => {
    const store = mount();
    fireEvent.click(screen.getByRole("button", { name: "Remove de" }));
    const confirm = await screen.findByRole("button", { name: "Remove" });
    const other = savedText.replace("Befragung", "Umfrage");
    act(() => {
      store.load(other);
    });
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(store.text()).toBe(other);
  });

  it("sets the source language of a questionnaire without one", () => {
    const store = mount(
      {},
      '{"resourceType": "Questionnaire", "status": "draft"}',
    );
    fireEvent.change(screen.getByLabelText("Source language"), {
      target: { value: "en" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(store.questionnaire().language).toBe("en");
  });

  it("marks texts that changed since the saved version and lists the changes", () => {
    const store = mount({
      baseline: savedText,
      renderLanguageStatus: (language) => <span>Approved {language}</span>,
    });
    expect(screen.getByText("Approved de")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Translation language"), {
      target: { value: "de" },
    });
    const field = screen.getByRole("textbox", { name: "Title in de" });
    fireEvent.change(field, { target: { value: "Neu" } });
    expect(described(field)).toBe("Check-in | Changed since the saved version");
    store.updateItem(store.getState().document.items[1]?.uid ?? "", (item) => {
      item.required = true;
    });
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    const wording = screen.getByRole("region", { name: "Wording" });
    expect(wording.textContent).toContain("Changed the de text of Title.");
    expect(
      screen.getByRole("region", { name: "Structure and conditions" })
        .textContent,
    ).toContain("Changed required of note.");
  });

  it("lists a change of a number's digits alone", () => {
    const text = (answer: string) =>
      `{"resourceType":"Questionnaire","status":"draft","language":"en","item":[{"linkId":"a","type":"decimal","text":"A"},{"linkId":"b","type":"string","text":"B","enableWhen":[{"question":"a","operator":"=","answerDecimal":${answer}}]}]}`;
    const store = mount(
      { baseline: text("80.00000000000000001") },
      text("80.00000000000000001"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    expect(
      screen.getByText("No changes since the saved version."),
    ).toBeTruthy();
    act(() => {
      store.updateItem(at(store.getState().document.items, 1).uid, (item) => {
        const condition = item.enableWhen?.[0];
        if (condition) condition.answerDecimal = 80;
      });
    });
    expect(screen.getByText("Changed enableWhen of b.")).toBeTruthy();
  });

  it("speaks German when the interface is German", () => {
    mount({ uiLocale: "de" });
    expect(screen.getByLabelText("Sprache hinzufügen")).toBeTruthy();
    expect(screen.getByText("1 von 4 übersetzt")).toBeTruthy();
  });

  it("keeps the table while the last translation is cleared and after an undo with the filter on", () => {
    const store = mount();
    fireEvent.change(screen.getByLabelText("Translation language"), {
      target: { value: "de" },
    });
    const title = screen.getByRole("textbox", { name: "Title in de" });
    fireEvent.change(title, { target: { value: "" } });
    expect(screen.getByRole("textbox", { name: "Title in de" })).toBe(title);
    store.undo();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Only texts without a de translation",
      }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "note Text in de" }), {
      target: { value: "Sonst?" },
    });
    act(() => {
      store.undo();
    });
    const note = screen.getByRole("textbox", { name: "note Text in de" });
    fireEvent.change(note, { target: { value: "S" } });
    expect(screen.getByRole("textbox", { name: "note Text in de" })).toBe(note);
  });

  it("adds a language with Enter and shows an item from its row", () => {
    const store = mount();
    const input = screen.getByLabelText("Add a language");
    fireEvent.change(input, { target: { value: "x-" } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(input, { target: { value: "fr" } });
    fireEvent.submit(input);
    expect(store.getState().language).toBe("fr");
    fireEvent.click(
      at(screen.getAllByRole("button", { name: "Show item drink" }), 0),
    );
    expect(store.getState().selection).toBe(
      store.getState().document.items[0]?.uid,
    );
    expect(
      screen
        .getByRole("button", { name: "Items" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
});

it("offers no removal of a language that an element of a wrong type would keep", () => {
  mount(
    {},
    `${JSON.stringify({
      ...saved,
      _title: {
        extension: [
          translation("fr", "Bilan"),
          {
            url: "http://hl7.org/fhir/StructureDefinition/translation",
            extension: [
              { url: "lang", valueCode: "de" },
              { url: "content", valueString: 5 },
            ],
          },
        ],
      },
    })}\n`,
  );
  const remove = screen.getByRole("button", { name: "Remove fr" });
  expect((remove as HTMLButtonElement).disabled).toBe(true);
  expect(remove.getAttribute("aria-describedby")).toBeTruthy();
});

it("offers no removal of a language that a hidden item of a wrong type would keep", () => {
  mount(
    {},
    `${JSON.stringify({
      ...saved,
      item: [
        ...(saved.item ?? []),
        {
          linkId: "hidden",
          type: "display",
          text: "Hidden",
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/questionnaire-hidden",
              valueBoolean: true,
            },
          ],
          _text: {
            extension: [
              translation("de", "Versteckt"),
              {
                url: "http://hl7.org/fhir/StructureDefinition/translation",
                extension: [
                  { url: "lang", valueCode: "fr" },
                  { url: "content", valueString: 42 },
                ],
              },
            ],
          },
        },
      ],
    })}\n`,
  );
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Remove de" })
      .disabled,
  ).toBe(true);
});

it("keeps the data of a translation that is emptied and retyped, and removes it when left empty", () => {
  const content = {
    url: "content",
    valueString: "Befragung",
    _valueString: { extension: [{ url: "urn:source", valueString: "team A" }] },
  };
  const store = mount(
    {},
    `${JSON.stringify({
      ...saved,
      _title: {
        extension: [
          {
            url: "http://hl7.org/fhir/StructureDefinition/translation",
            extension: [{ url: "lang", valueCode: "de" }, content],
          },
        ],
      },
    })}\n`,
  );
  fireEvent.change(screen.getByLabelText("Translation language"), {
    target: { value: "de" },
  });
  const title = screen.getByRole("textbox", { name: "Title in de" });
  fireEvent.change(title, { target: { value: "" } });
  fireEvent.change(title, { target: { value: "Umfrage" } });
  fireEvent.blur(title);
  expect(store.questionnaire()._title).toEqual({
    extension: [
      {
        url: "http://hl7.org/fhir/StructureDefinition/translation",
        extension: [
          { url: "lang", valueCode: "de" },
          { ...content, valueString: "Umfrage" },
        ],
      },
    ],
  });
  fireEvent.change(title, { target: { value: "" } });
  expect(store.questionnaire()._title).toBeDefined();
  fireEvent.blur(title);
  expect(store.questionnaire()._title).toBeUndefined();
});

it("names the texts of a value set by its id", () => {
  const set = (id: string) => ({
    resourceType: "ValueSet",
    id,
    status: "active",
    compose: {
      include: [
        { system: "urn:s", concept: [{ code: "other", display: "Other" }] },
      ],
    },
  });
  mount(
    {},
    `${JSON.stringify({
      ...saved,
      contained: [set("first"), set("second")],
      item: [
        { linkId: "a", type: "choice", text: "A", answerValueSet: "#first" },
        { linkId: "b", type: "choice", text: "B", answerValueSet: "#second" },
      ],
    })}\n`,
  );
  fireEvent.change(screen.getByLabelText("Translation language"), {
    target: { value: "de" },
  });
  expect(
    screen.getByRole("textbox", { name: "first Value set answer other in de" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("textbox", {
      name: "second Value set answer other in de",
    }),
  ).toBeTruthy();
});

describe("another store", () => {
  it("starts with the items and closes the Changes tab without a baseline", () => {
    const { rerender } = render(
      <AnvilEditor store={createEditorStore(savedText)} baseline={savedText} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Translations" }));
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    expect(screen.getByRole("tab", { name: "Changes" })).toBeTruthy();
    rerender(<AnvilEditor store={createEditorStore(savedText)} />);
    expect(
      screen
        .getByRole("button", { name: "Items" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen.queryByRole("complementary", { name: "Side panel" }),
    ).toBeNull();
  });

  it("keeps the view a host controls", () => {
    const { rerender } = render(
      <AnvilEditor store={createEditorStore(savedText)} view="translations" />,
    );
    rerender(
      <AnvilEditor store={createEditorStore(savedText)} view="translations" />,
    );
    expect(
      screen
        .getByRole("button", { name: "Translations" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("keeps the focus where it is after a store replaces the one an item was shown from", async () => {
    const Host = ({
      store,
    }: {
      store: ReturnType<typeof createEditorStore>;
    }) => (
      <>
        <input aria-label="Host field" />
        <AnvilEditor store={store} />
      </>
    );
    const { rerender } = render(<Host store={createEditorStore(savedText)} />);
    fireEvent.click(screen.getByRole("button", { name: "Translations" }));
    fireEvent.change(screen.getByLabelText("Translation language"), {
      target: { value: "de" },
    });
    fireEvent.click(
      at(screen.getAllByRole("button", { name: "Show item drink" }), 0),
    );
    const other = createEditorStore(savedText);
    rerender(<Host store={other} />);
    const field = screen.getByRole("textbox", { name: "Host field" });
    field.focus();
    await act(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        }),
    );
    expect(document.activeElement).toBe(field);
  });
});
