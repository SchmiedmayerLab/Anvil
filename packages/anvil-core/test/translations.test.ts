//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import fixtures from "@schmiedmayerlab/grove-fhir/questionnaire-translation-cases.json" with { type: "json" };
import {
  compareDocuments,
  createEditorStore,
  documentLanguages,
  documentTexts,
  type EditorDocument,
  fromQuestionnaire,
  hasTranslations,
  indentItem,
  itemsReferencing,
  keepsTranslations,
  isTranslated,
  type Questionnaire,
  type QuestionnaireAnswerOption,
  setExtensionValue,
  setTranslation,
  toQuestionnaire,
  translationOf,
  translationProgress,
  validateQuestionnaire,
} from "../src";
import { at } from "./helpers";

const translation = (lang: string, content: string) => ({
  url: "http://hl7.org/fhir/StructureDefinition/translation",
  extension: [
    { url: "lang", valueCode: lang },
    { url: "content", valueString: content },
  ],
});

describe.each(fixtures.cases)("shared case: $name", (testCase) => {
  const document = fromQuestionnaire(testCase.questionnaire as Questionnaire);

  it("lists the texts", () => {
    expect(
      new Set(
        documentTexts(document).map(({ path, source }) => `${path} ${source}`),
      ),
    ).toEqual(
      new Set(testCase.texts.map(({ path, source }) => `${path} ${source}`)),
    );
  });

  it("offers the languages", () => {
    expect(documentLanguages(document).map((tag) => tag.toLowerCase())).toEqual(
      testCase.languages.map((tag) => tag.toLowerCase()),
    );
  });

  it("finds the untranslated texts", () => {
    const untranslated: Record<string, string[] | undefined> =
      testCase.untranslated;
    for (const [language, paths] of Object.entries(untranslated))
      expect(
        new Set(
          documentTexts(document)
            .filter((text) => !isTranslated(text, language))
            .map((text) => text.path),
        ),
      ).toEqual(new Set(paths));
  });
});

const bilingual = `{
    "resourceType": "Questionnaire",
    "status": "draft",
    "language": "en",
    "title": "Caf\\u00e9",
    "item": [
        {
            "linkId": "drink",
            "type": "choice",
            "text": "What did you drink?",
            "_text": {
                "extension": [
                    { "url": "https://example.org/other", "valueDecimal": 1.50 },
                    ${JSON.stringify(translation("DE", "Was?"))}
                ]
            },
            "answerOption": [
                { "valueCoding": { "system": "https://example.org", "code": "tea", "display": "Tea" } }
            ]
        }
    ]
}
`;

describe("translations in the store", () => {
  it("edits, adds and removes translations and keeps the rest of the source", () => {
    const store = createEditorStore(bilingual);
    const [, question, option] = documentTexts(store.getState().document);
    if (!question || !option) throw new Error("Expected the item texts");
    expect(question.key).toBe("Questionnaire.item[drink].text");
    expect(translationOf(question, "de")).toBe("Was?");

    store.update((document) => {
      setTranslation(document, question.path, "de", "Was haben Sie getrunken?");
      setTranslation(document, option.path, "de", "Tee");
    });
    const text = store.text();
    expect(text).toContain('"title": "Caf\\u00e9"');
    expect(text).toContain('"valueDecimal": 1.50');
    expect(text).toContain('{"url":"lang","valueCode":"DE"}');
    expect(text).toContain("Was haben Sie getrunken?");
    const document = store.getState().document;
    expect(translationProgress(document, "de")).toEqual({
      translated: 2,
      total: 3,
    });

    store.update((draft) => {
      setTranslation(draft, option.path, "de", "");
    });
    expect(
      store.questionnaire().item?.[0]?.answerOption?.[0]?.valueCoding,
    ).toEqual({
      system: "https://example.org",
      code: "tea",
      display: "Tea",
    });
    store.undo();
    store.undo();
    expect(store.text()).toBe(bilingual);
  });

  it("removes a language as one undoable step", () => {
    const store = createEditorStore(bilingual);
    store.addLanguage("fr");
    store.setLanguage("de");
    store.removeLanguage("de");
    expect(store.getState().language).toBeNull();
    expect(documentLanguages(store.getState().document)).toEqual(["en"]);
    expect(store.text()).toContain("https://example.org/other");
    expect(store.getState().addedLanguages).toEqual(["fr"]);
    store.removeLanguage("fr");
    expect(store.getState().addedLanguages).toEqual([]);
    store.undo();
    expect(store.text()).toBe(bilingual);
  });

  it("writes a Markdown translation of Markdown", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [
        {
          linkId: "a",
          type: "display",
          text: "A",
          _text: {
            extension: [
              {
                url: "http://hl7.org/fhir/StructureDefinition/rendering-markdown",
                valueMarkdown: "**A**",
              },
            ],
          },
        },
      ],
    });
    const markdown = documentTexts(store.getState().document).find(
      (text) => text.kind === "markdownText",
    );
    if (!markdown) throw new Error("Expected the Markdown text");
    store.update((document) => {
      setTranslation(document, markdown.path, "de", "**B**");
    });
    expect(
      store.questionnaire().item?.[0]?._text?.extension?.[0]?._valueMarkdown,
    ).toEqual({
      extension: [
        {
          url: "http://hl7.org/fhir/StructureDefinition/translation",
          extension: [
            { url: "lang", valueCode: "de" },
            { url: "content", valueMarkdown: "**B**" },
          ],
        },
      ],
    });
  });

  it("edits the content that readers take from a part with two values", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "A",
      _title: {
        extension: [
          {
            url: "http://hl7.org/fhir/StructureDefinition/translation",
            extension: [
              { url: "lang", valueCode: "de" },
              { url: "content", valueString: "B", valueMarkdown: "B" },
            ],
          },
        ],
      },
    });
    const title = () => at(documentTexts(store.getState().document), 0);
    store.update((document) => {
      setTranslation(document, title().path, "de", "C");
    });
    expect(translationOf(title(), "de")).toBe("C");
  });

  it("lets the first translation of a language decide and keeps other entries", () => {
    const url = "http://hl7.org/fhir/StructureDefinition/translation";
    const lang = { url: "lang", valueCode: "de" };
    const second = {
      url,
      extension: [lang, { url: "content", valueString: "B" }],
    };
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "A",
      _title: { extension: [null, { url, extension: [null, lang] }, second] },
    } as unknown as Questionnaire);
    const [title] = documentTexts(store.getState().document);
    if (!title) throw new Error("Expected the title");
    expect(isTranslated(title, "de")).toBe(false);
    expect(documentLanguages(store.getState().document)).toEqual(["en"]);
    store.update((document) => {
      setTranslation(document, title.path, "de", "Hallo");
    });
    const [first, translation] =
      (store.questionnaire()._title?.extension as unknown[] | undefined) ?? [];
    expect(first).toBeNull();
    expect(translation).toEqual({
      url,
      extension: [null, lang, { url: "content", valueString: "Hallo" }],
    });
  });
});

const questionnaire = (item: Questionnaire["item"]): Questionnaire => ({
  resourceType: "Questionnaire",
  status: "active",
  language: "en",
  item,
});
const question = (linkId: string) => ({
  linkId,
  type: "boolean" as const,
  text: linkId,
});
const group = (linkId: string, item: Array<ReturnType<typeof question>>) => ({
  linkId,
  type: "group" as const,
  text: linkId,
  item,
});

describe("changes against a saved version", () => {
  const saved = questionnaire([
    group("first", [question("a"), question("b")]),
    group("second", [question("c")]),
  ]);

  it("separates wording from structure", () => {
    const edited = structuredClone(saved);
    const a = edited.item?.[0]?.item?.[0];
    if (!a) throw new Error("Expected item a");
    a.text = "Changed";
    a._text = { extension: [translation("de", "Neu")] };
    a.required = true;
    expect(
      compareDocuments(fromQuestionnaire(saved), fromQuestionnaire(edited)),
    ).toEqual([
      {
        kind: "source",
        change: "changed",
        key: "Questionnaire.item[a].text",
        linkId: "a",
        text: "text",
      },
      {
        kind: "translation",
        key: "Questionnaire.item[a].text",
        linkId: "a",
        text: "text",
        language: "de",
      },
      { kind: "changed", item: "a", elements: ["required"] },
    ]);
  });

  it("reports moves, reorders, additions and removals by linkId", () => {
    const edited = questionnaire([
      group("first", [question("b")]),
      group("second", [question("c"), question("a"), question("d")]),
    ]);
    expect(
      compareDocuments(fromQuestionnaire(saved), fromQuestionnaire(edited)),
    ).toEqual([
      { kind: "moved", item: "a", parent: "second" },
      { kind: "added", item: "d" },
    ]);
  });

  it("reports a group nested by the store as one move", () => {
    const store = createEditorStore(saved);
    const second = store.getState().document.items[1];
    if (!second) throw new Error("Expected the second group");
    store.update((document) => {
      indentItem(document, second.uid);
    });
    expect(
      compareDocuments(fromQuestionnaire(saved), store.getState().document),
    ).toEqual([{ kind: "moved", item: "second", parent: "first" }]);
  });

  it("reports questionnaire details and removed items", () => {
    const edited = {
      ...questionnaire([group("first", [question("a")])]),
      status: "draft" as const,
    };
    expect(
      compareDocuments(fromQuestionnaire(saved), fromQuestionnaire(edited)),
    ).toEqual([
      { kind: "details", elements: ["status"] },
      { kind: "removed", item: "b" },
      { kind: "removed", item: "second" },
      { kind: "removed", item: "c" },
    ]);
  });
});

describe("review cases", () => {
  const markdown = (content: string) => ({
    url: "http://hl7.org/fhir/StructureDefinition/rendering-markdown",
    valueMarkdown: content,
  });

  it("removes a language when a translation precedes a Markdown text", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [
        {
          linkId: "a",
          type: "display",
          text: "Hi",
          _text: {
            extension: [
              translation("de", "Hallo"),
              {
                ...markdown("**Hi**"),
                _valueMarkdown: { extension: [translation("de", "**Hallo**")] },
              },
              translation("de", "Doppelt"),
            ],
          },
        },
      ],
    });
    store.setLanguage("de");
    store.removeLanguage("de");
    expect(documentLanguages(store.getState().document)).toEqual(["en"]);
    expect(store.questionnaire().item?.[0]?._text).toEqual({
      extension: [markdown("**Hi**")],
    });
    expect(store.getState().language).toBeNull();
  });

  it("translates a Markdown text whose item has no plain text", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [
        {
          linkId: "a",
          type: "display",
          _text: { extension: [markdown("**Hi**")] },
        },
      ],
    });
    const [text] = documentTexts(store.getState().document);
    if (!text) throw new Error("Expected the Markdown text");
    store.update((document) => {
      setTranslation(document, text.path, "de", "**Hallo**");
    });
    expect(
      isTranslated(at(documentTexts(store.getState().document), 0), "de"),
    ).toBe(true);
  });

  it("orders texts by item and names options by code", () => {
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "T",
      item: [
        {
          linkId: "q1",
          prefix: "1.",
          type: "choice",
          text: "One",
          answerOption: [{ valueCoding: { code: "x", display: "X" } }],
        },
        { linkId: "q2", prefix: "2.", type: "string", text: "Two" },
      ],
    });
    expect(documentTexts(document).map((text) => text.key)).toEqual([
      "Questionnaire.title",
      "Questionnaire.item[q1].text",
      "Questionnaire.item[q1].prefix",
      "Questionnaire.item[q1].answerOption[|x].valueCoding.display",
      "Questionnaire.item[q2].text",
      "Questionnaire.item[q2].prefix",
    ]);
  });

  it("compares translations without a base language and reports added, removed and blank texts", () => {
    const saved = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "a",
          type: "string",
          text: "A",
          prefix: "1.",
          _text: { extension: [translation("de", "x")] },
        },
        { linkId: "b", type: "string", text: " " },
      ],
    });
    const edited = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      title: "New",
      item: [
        {
          linkId: "a",
          type: "string",
          text: "A",
          _text: { extension: [translation("de", "y")] },
        },
        { linkId: "b", type: "string", text: "B" },
      ],
    });
    expect(compareDocuments(saved, edited)).toEqual([
      {
        kind: "source",
        change: "added",
        key: "Questionnaire.title",
        text: "title",
      },
      {
        kind: "translation",
        language: "de",
        key: "Questionnaire.item[a].text",
        linkId: "a",
        text: "text",
      },
      {
        kind: "source",
        change: "added",
        key: "Questionnaire.item[b].text",
        linkId: "b",
        text: "text",
      },
      {
        kind: "source",
        change: "removed",
        key: "Questionnaire.item[a].prefix",
        linkId: "a",
        text: "prefix",
      },
    ]);
  });

  it("reports only the inserted item, not its shifted siblings", () => {
    const saved = questionnaire([question("a"), question("b"), question("c")]);
    const edited = questionnaire([
      question("new"),
      question("a"),
      question("c"),
      question("b"),
    ]);
    expect(
      compareDocuments(fromQuestionnaire(saved), fromQuestionnaire(edited)),
    ).toEqual([
      { kind: "added", item: "new" },
      { kind: "reordered", item: "b" },
    ]);
  });

  it("keys extension texts by URL and options by system and code", () => {
    const shortText = {
      url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-shortText",
      valueString: "Short",
    };
    const item = (extension: unknown[]) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        item: [
          {
            linkId: "a",
            type: "choice",
            text: "A",
            extension: extension as never,
            answerOption: [
              { valueCoding: { system: "s1", code: "1", display: "One" } },
              { valueCoding: { system: "s2", code: "1", display: "Uno" } },
            ],
          },
        ],
      });
    const before = item([shortText]);
    const after = item([
      {
        url: "https://example.org/fhir/StructureDefinition/note",
        valueBoolean: true,
      },
      shortText,
    ]);
    expect(documentTexts(after).map((text) => text.key)).toContain(
      "Questionnaire.item[a].extension[http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-shortText#0].valueString",
    );
    expect(new Set(documentTexts(after).map((text) => text.key)).size).toBe(4);
    expect(compareDocuments(before, after)).toEqual([
      { kind: "changed", item: "a", elements: ["extension"] },
    ]);
  });

  it("reports a changed translation of a blank text as structure", () => {
    const blankText = (content: string) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        item: [
          {
            linkId: "a",
            type: "display",
            text: "",
            _text: { extension: [translation("de", content)] },
          },
        ],
      });
    expect(compareDocuments(blankText("x"), blankText("y"))).toEqual([
      { kind: "changed", item: "a", elements: ["_text"] },
    ]);
  });

  it("removes a language also from codes and hidden items, and changes only the first translation into a language", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [
        {
          linkId: "a",
          type: "boolean",
          text: "A",
          _text: {
            extension: [translation("de-CH", "x"), translation("de-ch", "y")],
          },
          code: [
            {
              code: "c",
              display: "C",
              _display: { extension: [translation("de-CH", "C")] },
            },
          ],
        },
        {
          linkId: "h",
          type: "display",
          text: "Hidden",
          _text: { extension: [translation("de-CH", "Versteckt")] },
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/questionnaire-hidden",
              valueBoolean: true,
            },
          ],
        },
      ],
    });
    const [text] = documentTexts(store.getState().document);
    if (!text) throw new Error("Expected the item text");
    store.update((document) => {
      setTranslation(document, text.path, "DE-ch", "z");
    });
    expect(store.questionnaire().item?.[0]?._text).toEqual({
      extension: [translation("de-CH", "z"), translation("de-ch", "y")],
    });
    store.removeLanguage("de-ch");
    expect(store.text()).not.toContain("de-CH");
  });

  it("names a changed value set concept by its code", () => {
    const withDisplay = (display: string) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        contained: [
          {
            resourceType: "ValueSet",
            id: "vs",
            status: "active",
            compose: {
              include: [{ system: "s", concept: [{ code: "x", display }] }],
            },
          },
        ],
        item: [
          { linkId: "a", type: "choice", text: "A", answerValueSet: "#vs" },
        ],
      });
    expect(compareDocuments(withDisplay("X"), withDisplay("Y"))).toEqual([
      expect.objectContaining({
        kind: "source",
        code: "x",
        text: "valueSetDisplay",
      }),
    ]);
  });

  describe("a value set that only a removed question references", () => {
    const version = (questions: string[], good = "Good") =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        contained: [
          {
            resourceType: "ValueSet",
            id: "moods",
            status: "active",
            compose: {
              include: [
                { system: "urn:m", concept: [{ code: "g", display: good }] },
              ],
            },
          },
          {
            resourceType: "ValueSet",
            id: "all",
            status: "active",
            compose: { include: [{ valueSet: ["#moods"] }] },
            expansion: {
              timestamp: "2026-01-01T00:00:00Z",
              contains: [
                { system: "urn:m", code: "g", display: "Good" },
                { system: "urn:m", code: "p", display: "Poor" },
              ],
            },
          },
          {
            resourceType: "ValueSet",
            id: "units",
            status: "active",
            compose: {
              include: [
                { system: "urn:u", concept: [{ code: "h", display: "hours" }] },
              ],
            },
          },
        ],
        item: [
          { linkId: "a", type: "choice", text: "A", answerValueSet: "#all" },
          ...(questions.includes("b") ?
            [
              {
                linkId: "b",
                type: "choice" as const,
                text: "B",
                answerValueSet: "#moods",
              },
            ]
          : []),
          ...(questions.includes("c") ?
            [
              {
                linkId: "c",
                type: "quantity" as const,
                text: "C",
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unitValueSet",
                    valueCanonical: "#units",
                  },
                ],
              },
            ]
          : []),
        ],
      });

    it("reports only the removed questions", () => {
      expect(compareDocuments(version(["b", "c"]), version([]))).toEqual([
        { kind: "removed", item: "b" },
        { kind: "removed", item: "c" },
      ]);
    });

    it.each([
      ["compose", false],
      ["expansion", true],
    ])(
      "names an added display by the answers of the %s of a value set that only the removed question used for units",
      (_name, expanded) => {
        const shared = (units: boolean, codes: string[]) => {
          const concepts = codes.map((code) => ({
            code,
            display: code.toUpperCase(),
            _display: { extension: [translation("de", code)] },
          }));
          return fromQuestionnaire({
            resourceType: "Questionnaire",
            status: "draft",
            language: "en",
            contained: [
              {
                resourceType: "ValueSet",
                id: "vs",
                status: "active",
                ...(expanded ?
                  {
                    expansion: {
                      timestamp: "2026-01-01T00:00:00Z",
                      contains: concepts.map((concept) => ({
                        system: "urn:s",
                        ...concept,
                      })),
                    },
                  }
                : {
                    compose: {
                      include: [{ system: "urn:s", concept: concepts }],
                    },
                  }),
              },
            ],
            item: [
              { linkId: "a", type: "choice", text: "A", answerValueSet: "#vs" },
              ...(units ?
                [
                  {
                    linkId: "q",
                    type: "quantity" as const,
                    text: "Q",
                    extension: [
                      {
                        url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unitValueSet",
                        valueCanonical: "#vs",
                      },
                    ],
                  },
                ]
              : []),
            ],
          });
        };
        const kind = expanded ? "valueSetExpansionDisplay" : "valueSetDisplay";
        expect(
          compareDocuments(shared(true, ["x"]), shared(false, ["x", "y"])),
        ).toEqual([
          expect.objectContaining({
            kind: "source",
            change: "added",
            text: kind,
          }),
          expect.objectContaining({ kind: "translation", text: kind }),
          // The added concept also changes the structure of the value set.
          expect.objectContaining({ kind: "details", elements: ["contained"] }),
          { kind: "removed", item: "q" },
        ]);
      },
    );

    it("names a text by its own kind when another text has the same key", () => {
      const prefixUrl =
        "http://hl7.org/fhir/StructureDefinition/questionnaire-optionPrefix";
      const options = (added: boolean) =>
        fromQuestionnaire({
          resourceType: "Questionnaire",
          status: "draft",
          language: "en",
          item: [
            {
              linkId: "a",
              type: "choice",
              text: "A",
              answerOption: [
                {
                  valueString: "Yes",
                  extension: [{ url: prefixUrl, valueString: "A" }],
                },
                ...(added ?
                  [
                    {
                      valueString: `Yes].extension[${prefixUrl}#0`,
                      _valueString: { extension: [translation("de", "Ja")] },
                    },
                  ]
                : []),
              ],
            },
          ],
        });
      const texts = compareDocuments(options(false), options(true)).flatMap(
        (change) => ("text" in change ? [change.text] : []),
      );
      expect(texts).not.toContain("optionPrefix");
      expect(texts).toContain("optionString");
    });

    it("reports a changed display of that value set as wording", () => {
      expect(compareDocuments(version(["b"]), version([], "Fine"))).toEqual([
        expect.objectContaining({
          kind: "source",
          change: "changed",
          code: "g",
          text: "valueSetDisplay",
        }),
        { kind: "removed", item: "b" },
      ]);
    });
  });
});

describe("JSON elements of a wrong type", () => {
  const keep = { url: "urn:keep", valueString: "Keep me" };
  it.each([
    ["a list", { _title: [{ extension: [keep] }] }],
    ["an element with a string extension", { _title: { extension: "x" } }],
    ["a string", { _title: "x" }],
  ])("keeps %s and reports it until it is repaired", (_name, element) => {
    const text = JSON.stringify(
      {
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        title: "Title",
        ...element,
        item: [
          {
            linkId: "q",
            type: "string",
            text: "Question",
            _text: element._title,
          },
        ],
      },
      null,
      2,
    );
    const store = createEditorStore(text);
    const { document } = store.getState();
    expect(
      documentTexts(document).map(({ path, editable }) => [path, editable]),
    ).toEqual([
      ["Questionnaire.title", false],
      ["Questionnaire.item[0].text", false],
    ]);
    expect(() =>
      store.update((draft) => {
        setTranslation(draft, "Questionnaire.title", "de", "Titel");
      }),
    ).toThrow(RangeError);
    expect(store.text()).toBe(text);
    expect(
      validateQuestionnaire(store.questionnaire())
        .filter(({ code }) => code === "anvil.translation.element")
        .map(({ path, itemPath, linkId }) => ({ path, itemPath, linkId })),
    ).toEqual([
      { path: "Questionnaire.title", itemPath: undefined, linkId: undefined },
      { path: "Questionnaire.item[0].text", itemPath: [0], linkId: "q" },
    ]);
  });

  it.each([
    ["a single translation without its list", translation("de", "Alt")],
    ["a list with a number", [translation("de", "Alt"), 1]],
  ])("keeps %s, which readers do not take", (_name, extension) => {
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "Title",
      _title: { extension: extension as never },
    });
    expect(documentTexts(document)[0]?.editable).toBe(false);
    expect(() => {
      setTranslation(document, "Questionnaire.title", "de", "Neu");
    }).toThrow(RangeError);
    expect(document.root._title).toEqual({ extension });
  });
});

describe("a source language that is no string", () => {
  it("compares the translations without one", () => {
    const version = (german: string) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: 23 as never,
        title: "Title",
        _title: {
          extension: [translation("fr", "Titre"), translation("de", german)],
        },
      });
    expect(compareDocuments(version("Titel"), version("Name"))).toEqual([
      expect.objectContaining({ kind: "translation", language: "de" }),
    ]);
  });
});

describe("answer options and value set concepts in changes", () => {
  const withOptions = (answerOption: QuestionnaireAnswerOption[]) =>
    fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [{ linkId: "q", type: "choice", text: "Q", answerOption }],
    });
  const kinds = (
    before: QuestionnaireAnswerOption[],
    after: QuestionnaireAnswerOption[],
  ) =>
    compareDocuments(withOptions(before), withOptions(after)).map((change) => {
      if (change.kind === "changed") return `changed ${change.elements.join()}`;
      return change.kind === "source" ? `source ${change.change}` : change.kind;
    });
  const never = { valueString: "Never" };
  const always = { valueString: "Always" };
  const coded = (code: string, display = code.toUpperCase()) => ({
    valueCoding: { system: "urn:s", code, display },
  });

  it("reports reordered, inserted and removed string options as structure", () => {
    expect(kinds([never, always], [always, never])).toEqual([
      "changed answerOption",
    ]);
    expect(kinds([never], [never, always])).toEqual([
      "source added",
      "changed answerOption",
    ]);
    expect(kinds([never, always], [always])).toEqual([
      "source removed",
      "changed answerOption",
    ]);
    expect(
      kinds(
        [never],
        [{ ...never, _valueString: { extension: [translation("de", "Nie")] } }],
      ),
    ).toEqual(["translation"]);
  });

  it("reports reordered, inserted and removed coded options as structure", () => {
    const [a, b] = [coded("a"), coded("b")];
    expect(kinds([a, b], [b, a])).toEqual(["changed answerOption"]);
    expect(kinds([a], [a, b])).toEqual([
      "source added",
      "changed answerOption",
    ]);
    expect(kinds([a, b], [b])).toEqual([
      "source removed",
      "changed answerOption",
    ]);
    expect(kinds([a], [coded("a", "Changed")])).toEqual(["source changed"]);
  });

  it("compares objects without regard to the order of their members", () => {
    expect(
      kinds(
        [{ valueCoding: { system: "urn:s", code: "a" } }],
        [{ valueCoding: { code: "a", system: "urn:s" } }],
      ),
    ).toEqual([]);
  });

  it("names value set concepts and expansion entries by their codes", () => {
    const concept = (code: string) => ({ code, display: code.toUpperCase() });
    const withSet = (codes: string[]) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        contained: [
          {
            resourceType: "ValueSet",
            id: "composed",
            status: "active",
            compose: {
              include: [{ system: "urn:s", concept: codes.map(concept) }],
            },
          },
          {
            resourceType: "ValueSet",
            id: "expanded",
            status: "active",
            expansion: {
              contains: codes.map((code) => ({
                system: "urn:s",
                ...concept(code),
              })),
            },
          },
        ],
        item: [
          {
            linkId: "a",
            type: "choice",
            text: "A",
            answerValueSet: "#composed",
          },
          {
            linkId: "b",
            type: "choice",
            text: "B",
            answerValueSet: "#expanded",
          },
        ],
      });
    expect(compareDocuments(withSet(["x", "y"]), withSet(["y", "x"]))).toEqual([
      { kind: "details", elements: ["contained"] },
    ]);
    expect(
      documentTexts(withSet(["x", "y"]))
        .filter(({ kind }) => kind.startsWith("valueSet"))
        .map(({ key }) => key),
    ).toEqual([
      "Questionnaire.contained[composed].compose.include[urn:s].concept[x].display",
      "Questionnaire.contained[composed].compose.include[urn:s].concept[y].display",
      "Questionnaire.contained[expanded].expansion.contains[urn:s|x].display",
      "Questionnaire.contained[expanded].expansion.contains[urn:s|y].display",
    ]);
  });
});

describe("removing a language from lists of primitives", () => {
  it("keeps the positions and other extensions of the list", () => {
    const keep = { url: "urn:keep", valueString: "Keep" };
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "Title",
      _title: { extension: [translation("de", "Titel")] },
      subjectType: ["Patient", "Group", "Device"],
      _subjectType: [
        { extension: [translation("de", "Patient")] },
        { extension: [keep, translation("de", "Gruppe")] },
        null,
      ],
      code: [{ system: "urn:s", code: "c" }],
    } as unknown as Questionnaire);
    store.removeLanguage("de");
    const exported = store.questionnaire() as Record<string, unknown>;
    expect(exported._title).toBeUndefined();
    expect(exported._subjectType).toEqual([null, { extension: [keep] }, null]);

    const single = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      subjectType: ["Patient"],
      _subjectType: [{ extension: [translation("de", "Patient")] }],
    } as unknown as Questionnaire);
    single.removeLanguage("de");
    expect(
      (single.questionnaire() as Record<string, unknown>)._subjectType,
    ).toBeUndefined();
  });
});

describe("texts of a document that changes", () => {
  it("reads the texts again after an edit of a mutable document", () => {
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "Title",
    });
    expect(translationProgress(document, "de")).toEqual({
      translated: 0,
      total: 1,
    });
    setTranslation(document, "Questionnaire.title", "de", "Titel");
    expect(translationProgress(document, "de")).toEqual({
      translated: 1,
      total: 1,
    });
  });

  it("keeps the texts of a store's document and does not let them change", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      title: "Title",
    });
    const { document } = store.getState();
    const texts = documentTexts(document);
    expect(documentTexts(document)).toBe(texts);
    expect(Object.isFrozen(texts)).toBe(true);
    expect(Object.isFrozen(texts[0])).toBe(true);
  });
});

describe("further review cases", () => {
  it("names unit options by their code, so a reorder changes no text", () => {
    const unit = (code: string) => ({
      url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unitOption",
      valueCoding: { system: "urn:units", code, display: code.toUpperCase() },
    });
    const version = (codes: string[]) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        item: [
          {
            linkId: "q",
            type: "quantity",
            text: "Q",
            extension: codes.map(unit),
          },
        ],
      });
    expect(
      compareDocuments(version(["cup", "tbsp"]), version(["tbsp", "cup"])),
    ).toEqual([{ kind: "changed", item: "q", elements: ["extension"] }]);
  });

  it("compares numbers by the decimal value their JSON text spells", () => {
    const text = (answer: string) =>
      `{"resourceType":"Questionnaire","status":"draft","item":[{"linkId":"a","type":"decimal"},{"linkId":"b","type":"string","enableWhen":[{"question":"a","operator":"=","answerDecimal":${answer}}]}]}`;
    const changes = (before: string, after: string) =>
      compareDocuments(
        createEditorStore(text(before)).getState().document,
        createEditorStore(text(after)).getState().document,
        { baseline: text(before), edited: text(after) },
      );
    expect(changes("80.00000000000000001", "80")).toEqual([
      { kind: "changed", item: "b", elements: ["enableWhen"] },
    ]);
    expect(changes("80", "80.0")).toEqual([]);
  });

  it("warns about an expansion without codes, whose compose texts are not listed", () => {
    const issues = validateQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      contained: [
        {
          resourceType: "ValueSet",
          id: "vs",
          status: "active",
          compose: {
            include: [{ system: "urn:s", concept: [{ code: "cup" }] }],
          },
          expansion: { timestamp: "2026-10-01T00:00:00Z", total: 0 },
        },
      ],
      item: [{ linkId: "q", type: "choice", answerValueSet: "#vs" }],
    }).filter(({ code }) => code === "anvil.valueSet.expansion");
    expect(issues.map(({ path }) => path)).toEqual([
      "Questionnaire.contained[0].expansion",
    ]);
  });
});

describe("third review cases", () => {
  it("finds translations on strings a participant does not see", () => {
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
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
    });
    expect(documentLanguages(document)).toEqual(["en"]);
    expect(hasTranslations(document, "de")).toBe(true);
    expect(hasTranslations(document, "fr")).toBe(false);
  });

  it("keeps a translation whose parts hold a number, and its element on removal", () => {
    const text = `{"resourceType":"Questionnaire","status":"draft","language":"en","title":"Tea","_title":{"extension":[{"url":"http://hl7.org/fhir/StructureDefinition/translation","extension":[{"url":"lang","valueCode":"de"},1.50]}]},"description":"D","_description":{"extension":[${JSON.stringify(translation("de", "B"))},1.50]}}`;
    const store = createEditorStore(text);
    expect(
      documentTexts(store.getState().document).map(({ editable }) => editable),
    ).toEqual([false, false]);
    expect(hasTranslations(store.getState().document, "de")).toBe(false);
    store.removeLanguage("de");
    expect(store.text()).toBe(text);
  });

  it("appends missing content to a translation in place", () => {
    const text = `{"resourceType":"Questionnaire","status":"draft","language":"en","title":"Tea","_title":{"extension":[{"url":"http://hl7.org/fhir/StructureDefinition/translation","extension":[{"url":"lang","valueCode":"de"}]}]}}`;
    const store = createEditorStore(text);
    store.update((draft) => {
      setTranslation(draft, "Questionnaire.title", "de", "Tee");
    });
    expect(
      translationOf(at(documentTexts(store.getState().document), 0), "de"),
    ).toBe("Tee");
  });

  it("warns about an expansion of a wrong type", () => {
    expect(
      validateQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        contained: [
          {
            resourceType: "ValueSet",
            id: "u",
            status: "active",
            compose: {
              include: [
                {
                  system: "urn:units",
                  concept: [{ code: "g", display: "gram" }],
                },
              ],
            },
            expansion: [{ contains: [{ code: "kg" }] }],
          },
        ],
        item: [{ linkId: "q", type: "choice", answerValueSet: "#u" }],
      })
        .filter(({ code }) => code === "anvil.valueSet.expansion")
        .map(({ path }) => path),
    ).toEqual(["Questionnaire.contained[0].expansion"]);
  });

  it("reports changed translations into the source language and their other parts", () => {
    const version = (
      content: string,
      extra: Record<string, unknown> = {},
    ): EditorDocument =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        title: "Hi",
        _title: { extension: [{ ...translation("en", content), ...extra }] },
      });
    expect(compareDocuments(version("Hi"), version("Hello"))).toEqual([
      expect.objectContaining({ kind: "translation", language: "en" }),
    ]);
    expect(compareDocuments(version("Hi"), version("Hi", { id: "t" }))).toEqual(
      [{ kind: "details", elements: ["_title"] }],
    );
  });

  it("compares a number in a text's place as structure", () => {
    const version = (description: number) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        description,
      } as unknown as Questionnaire);
    expect(compareDocuments(version(1), version(2))).toEqual([
      { kind: "details", elements: ["description"] },
    ]);
  });

  it("warns about a canonical without a version that names several value sets", () => {
    const set = (id: string, version: string) => ({
      resourceType: "ValueSet",
      id,
      url: "urn:vs",
      version,
      status: "active",
      compose: { include: [{ system: "urn:s", concept: [{ code: id }] }] },
    });
    expect(
      validateQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        contained: [set("a", "1"), set("b", "2")],
        item: [{ linkId: "q", type: "choice", answerValueSet: "urn:vs" }],
      })
        .filter(({ code }) => code === "anvil.valueSet.ambiguous")
        .map(({ path }) => path),
    ).toEqual(["Questionnaire.item[0].answerValueSet"]);
  });
});

describe("fourth review cases", () => {
  const withContent = (content: Record<string, unknown>) =>
    fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "Hi",
      _title: {
        extension: [
          {
            url: "http://hl7.org/fhir/StructureDefinition/translation",
            extension: [
              { url: "lang", valueCode: "de" },
              { url: "content", ...content },
            ],
          },
        ],
      },
    });

  it.each([
    ["an object string", { valueString: { original: "Hallo" } }],
    ["another value type", { valueInteger: 5 }],
    ["a number next to Markdown", { valueString: 12, valueMarkdown: "Alt" }],
  ])("keeps a translation whose content is %s", (_name, content) => {
    const document = withContent(content);
    expect(documentTexts(document)[0]?.editable).toBe(false);
    expect(() => {
      setTranslation(document, "Questionnaire.title", "de", "Hallo");
    }).toThrow(RangeError);
  });

  it("keeps the spelling of a number next to a translation", () => {
    const text = (value: string) =>
      `{"resourceType":"Questionnaire","status":"draft","language":"en","title":"Hi","_title":{"extension":[${JSON.stringify(translation("de", "Hallo"))},{"url":"urn:x","valueDecimal":${value}}]}}`;
    const before = text("1.00000000000000001");
    const after = text("1.00000000000000002");
    expect(
      compareDocuments(
        createEditorStore(before).getState().document,
        createEditorStore(after).getState().document,
        { baseline: before, edited: after },
      ),
    ).toEqual([{ kind: "details", elements: ["_title"] }]);
  });

  it("reports changed metadata of a translation's content as structure", () => {
    const reviewed = {
      valueString: "Hallo",
      _valueString: {
        extension: [{ url: "urn:reviewed", valueBoolean: true }],
      },
    };
    expect(
      compareDocuments(
        withContent(reviewed),
        withContent({ valueString: "Hallo" }),
      ),
    ).toEqual([{ kind: "details", elements: ["_title"] }]);
    expect(
      compareDocuments(
        withContent({ valueString: "Hallo" }),
        withContent({ valueString: "Hallo", id: "c" }),
      ),
    ).toEqual([{ kind: "details", elements: ["_title"] }]);
  });

  it("names concepts across includes of one system, so reordering them changes no text", () => {
    const include = (code: string) => ({
      system: "urn:s",
      concept: [{ code, display: code.toUpperCase() }],
    });
    const version = (codes: string[]) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        contained: [
          {
            resourceType: "ValueSet",
            id: "vs",
            status: "active",
            compose: { include: codes.map(include) },
          },
        ],
        item: [
          { linkId: "q", type: "choice", text: "Q", answerValueSet: "#vs" },
        ],
      });
    expect(compareDocuments(version(["a", "b"]), version(["b", "a"]))).toEqual([
      { kind: "details", elements: ["contained"] },
    ]);
  });

  it("removes a language next to a list of primitives that the editor cannot change", () => {
    const text = `{"resourceType":"Questionnaire","status":"draft","language":"en","title":"T","_title":{"extension":[${JSON.stringify(translation("de", "Titel"))}]},"subjectType":["Patient","Group"],"_subjectType":[{"extension":[${JSON.stringify(translation("de", "Patient"))}]},1.50]}`;
    const store = createEditorStore(text);
    store.removeLanguage("de");
    expect(store.text()).toContain("1.50");
    expect(store.text()).not.toContain("Titel");
  });

  it("counts the questions that name a value set by its canonical URL", () => {
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      contained: [
        {
          resourceType: "ValueSet",
          id: "answers",
          url: "urn:test",
          version: "1",
          status: "active",
          compose: { include: [{ system: "urn:s", concept: [{ code: "a" }] }] },
        },
      ],
      item: [{ linkId: "q", type: "choice", answerValueSet: "urn:test|1" }],
    });
    expect(
      itemsReferencing(document, "answers").map(({ data }) => data.linkId),
    ).toEqual(["q"]);
  });
});

describe("fifth review cases", () => {
  it("writes no translation into an element that has an object next to its JSON element", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [
        {
          linkId: "q",
          type: "display",
          text: {
            extension: [{ url: "urn:other", valueMarkdown: "Other" }],
          },
          _text: {
            extension: [
              {
                url: "http://hl7.org/fhir/StructureDefinition/rendering-markdown",
                valueMarkdown: "Visible",
              },
            ],
          },
        },
      ],
    } as never);
    const text = documentTexts(store.getState().document).find(
      ({ source }) => source === "Visible",
    );
    expect(text?.editable).toBe(false);
  });

  it("compares the items of a repeated linkId by position", () => {
    const version = (first: string) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        item: [
          { linkId: "x", type: "display", text: first },
          { linkId: "x", type: "display", text: "B" },
        ],
      });
    expect(compareDocuments(version("A"), version("A"))).toEqual([]);
    expect(compareDocuments(version("A"), version("B"))).toEqual([
      expect.objectContaining({ kind: "source", change: "changed" }),
    ]);
  });

  it("compares translation content that readers cannot take as structure", () => {
    const version = (content: number) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        title: "Hi",
        _title: {
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/translation",
              extension: [
                { url: "lang", valueCode: "de" },
                { url: "content", valueString: content },
              ],
            },
          ],
        },
      } as never);
    expect(compareDocuments(version(42), version(43))).toEqual([
      { kind: "details", elements: ["_title"] },
    ]);
  });

  it("warns about a canonical with an empty version that fits several value sets", () => {
    const set = (version: string) => ({
      resourceType: "ValueSet",
      id: `v${version}`,
      url: "urn:q",
      version,
      status: "active",
      compose: { include: [{ system: "urn:s", concept: [{ code: "a" }] }] },
    });
    const issues = validateQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      contained: [set("1"), set("2")] as never,
      item: [{ linkId: "q", type: "choice", answerValueSet: "urn:q|" }],
    });
    expect(issues.map(({ code }) => code)).toContain(
      "anvil.valueSet.ambiguous",
    );
  });

  it("names the concepts of a large value set in time", () => {
    const concepts = Array.from({ length: 20000 }, (_, index) => ({
      code: `c${index}`,
      display: `Concept ${index}`,
    }));
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      contained: [
        {
          resourceType: "ValueSet",
          id: "vs",
          status: "active",
          compose: { include: [{ system: "urn:s", concept: concepts }] },
        },
      ],
      item: [{ linkId: "q", type: "choice", text: "Q", answerValueSet: "#vs" }],
    });
    const started = performance.now();
    const texts = documentTexts(document);
    // Naming each concept by a scan of all others took about 12 s for 20,000 concepts.
    expect(performance.now() - started).toBeLessThan(2000);
    expect(new Set(texts.map(({ key }) => key)).size).toBe(texts.length);
  });
});

describe("sixth review cases", () => {
  const titled = (extension: unknown[]) =>
    fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "Hi",
      _title: { extension },
    } as never);

  it("compares a later translation into a language as structure", () => {
    const version = (later: string) =>
      titled([translation("de", "Hallo"), translation("DE", later)]);
    expect(compareDocuments(version("Servus"), version("Moin"))).toEqual([
      { kind: "details", elements: ["_title"] },
    ]);
  });

  it("keeps a later translation into a language with its metadata when the first changes", () => {
    const later = {
      ...translation("DE", "Servus"),
      id: "later",
      extension: [
        ...translation("DE", "Servus").extension,
        { url: "urn:reviewed", valueBoolean: true },
      ],
    };
    const document = titled([translation("de", "Hallo"), later]);
    setTranslation(document, "Questionnaire.title", "de", "Guten Tag");
    expect(toQuestionnaire(document)._title).toEqual({
      extension: [translation("de", "Guten Tag"), later],
    });
  });

  it("tells that removing a language keeps translations in elements of a wrong type, also on hidden items", () => {
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [
        {
          linkId: "h",
          type: "display",
          text: "Hidden",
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
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/questionnaire-hidden",
              valueBoolean: true,
            },
          ],
        },
      ],
    } as never);
    expect(keepsTranslations(document, "de")).toBe(true);
    expect(keepsTranslations(document, "es")).toBe(false);
  });

  it("names items without a linkId apart from items with a numeric one", () => {
    const version = (first: string) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        item: [
          { type: "display", text: first },
          { linkId: "0", type: "display", text: "Second" },
        ],
      } as never);
    expect(compareDocuments(version("First"), version("First"))).toEqual([]);
    expect(compareDocuments(version("First"), version("Second"))).toEqual([
      expect.objectContaining({ kind: "source", change: "changed" }),
    ]);
    const keys = documentTexts(version("First")).map(({ key }) => key);
    expect(new Set(keys).size).toBe(2);
  });

  it("does not edit a translation whose language is not a string", () => {
    const document = titled([
      {
        url: "http://hl7.org/fhir/StructureDefinition/translation",
        extension: [
          { url: "lang", valueCode: 23 },
          { url: "content", valueString: "Bonjour" },
        ],
      },
    ]);
    expect(documentTexts(document)[0]?.editable).toBe(false);
    expect(
      validateQuestionnaire(toQuestionnaire(document)).map(({ code }) => code),
    ).toContain("anvil.translation.element");
  });
});

describe("seventh review cases", () => {
  it("clears only the first translation into a language and keeps later ones", () => {
    const later = { ...translation("DE", "Guten Tag"), id: "later" };
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      title: "Hi",
      _title: { extension: [translation("de", "Hallo"), later] },
    });
    setTranslation(document, "Questionnaire.title", "de", "");
    expect(toQuestionnaire(document)._title).toEqual({ extension: [later] });
  });

  it("fails to edit the extensions of an element that holds a string instead of a list", () => {
    const store = createEditorStore({
      resourceType: "Questionnaire",
      status: "draft",
      item: [
        {
          linkId: "name",
          type: "string",
          text: "Your name",
          extension: "legacy information",
        },
      ],
    } as never);
    expect(() => {
      store.update((document) => {
        const data = document.items[0]?.data;
        if (data) setExtensionValue(data, "urn:hint", "String", "x");
      });
    }).toThrow(RangeError);
    expect(store.text()).toContain("legacy information");
  });

  it("reports no wording change when a question is hidden", () => {
    const version = (hidden: boolean) =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        item: [
          {
            linkId: "a",
            type: "string",
            text: "Name",
            _text: { extension: [translation("de", "Name")] },
            ...(hidden ?
              {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/questionnaire-hidden",
                    valueBoolean: true,
                  },
                ],
              }
            : {}),
          },
        ],
      });
    expect(compareDocuments(version(false), version(true))).toEqual([
      { kind: "changed", item: "a", elements: ["extension"] },
    ]);
    expect(compareDocuments(version(true), version(false))).toEqual([
      { kind: "changed", item: "a", elements: ["extension"] },
    ]);
  });

  it("names no item by a linkId that is not a string", () => {
    const document = fromQuestionnaire({
      resourceType: "Questionnaire",
      status: "draft",
      language: "en",
      item: [{ linkId: 123, type: "string", text: "Name" }],
    } as never);
    expect(documentTexts(document)[0]?.key).toBe("Questionnaire.item[#0].text");
  });
});

describe("eighth review cases", () => {
  it("reports data of a translation that moves to another language", () => {
    const reviewed = {
      _valueString: {
        extension: [{ url: "urn:reviewed", valueBoolean: true }],
      },
    };
    const version = (on: "de" | "fr") =>
      fromQuestionnaire({
        resourceType: "Questionnaire",
        status: "draft",
        language: "en",
        title: "Hi",
        _title: {
          extension: (["de", "fr"] as const).map((language) => ({
            url: "http://hl7.org/fhir/StructureDefinition/translation",
            extension: [
              { url: "lang", valueCode: language },
              {
                url: "content",
                valueString: language === "de" ? "Hallo" : "Salut",
                ...(language === on ? reviewed : {}),
              },
            ],
          })),
        },
      } as never);
    expect(compareDocuments(version("de"), version("fr"))).toEqual([
      { kind: "details", elements: ["_title"] },
    ]);
  });
});
