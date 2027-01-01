//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Questionnaire,
  translationExtensionUrl,
} from "@schmiedmayerlab/anvil-core";
import { cleanup, render, within } from "@testing-library/react";
import { QuestionnaireOverview } from "../src";
import { query } from "./helpers";

afterEach(cleanup);

const german = (content: string) => ({
  extension: [
    {
      url: translationExtensionUrl,
      extension: [
        { url: "lang", valueCode: "de" },
        { url: "content", valueString: content },
      ],
    },
  ],
});
const system = "http://example.org/answers";
const yes = { system, code: "y", display: "Yes", _display: german("Ja") };

const questionnaire = {
  resourceType: "Questionnaire",
  url: "http://example.org/Questionnaire/habits",
  version: "1.2.0",
  status: "active",
  language: "en",
  title: "Habits",
  _title: german("Gewohnheiten"),
  item: [
    {
      linkId: "smoke",
      type: "choice",
      text: "Do you smoke?",
      _text: german("Rauchen Sie?"),
      answerOption: [
        { valueCoding: yes },
        { valueCoding: { system, code: "n", display: "No" } },
      ],
    },
    {
      linkId: "details",
      type: "group",
      text: "Details",
      enableWhen: [
        {
          question: "smoke",
          operator: "=",
          answerCoding: { system, code: "y" },
        },
      ],
      item: [{ linkId: "packs", type: "integer", text: "Packs per day" }],
    },
    {
      linkId: "never",
      type: "display",
      text: "Well done",
      _text: german("Gut gemacht"),
      enableWhen: [
        {
          question: "smoke",
          operator: "=",
          answerCoding: { system, code: "n" },
        },
      ],
    },
  ],
} as Questionnaire;

/** What a screen reader reads for each entry, with the nesting level of its list. */
const spoken = (container: HTMLElement) =>
  [...container.querySelectorAll("ol > li")].map((entry) => {
    let level = 0;
    for (
      let list = entry.closest("ol");
      list;
      list = list.parentElement?.closest("ol") ?? null
    )
      level += 1;
    const row = entry.querySelector(":scope > .anvil-flow-row");
    const parts = [...(row?.children ?? [])].filter(
      (part) =>
        part.getAttribute("aria-hidden") !== "true" &&
        !part.classList.contains("anvil-overview-options"),
    );
    return `${level} ${parts
      .map((part) => part.textContent)
      .filter(Boolean)
      .join(", ")}`;
  });

describe("questionnaire overview", () => {
  it("shows what identifies the questionnaire and does not claim to check the digest", () => {
    const { container, getByRole, queryByRole } = render(
      <QuestionnaireOverview questionnaire={questionnaire} digest="ab12" />,
    );
    const region = within(getByRole("region", { name: "Habits" }));
    expect(region.getByRole("heading", { name: "Habits" })).toBeTruthy();
    expect(
      [...container.querySelectorAll("dl > div")].map((fact) => [
        fact.querySelector("dt")?.textContent,
        fact.querySelector("dd")?.textContent,
      ]),
    ).toEqual([
      ["Version", "1.2.0"],
      ["Status", "Active"],
      ["Language", "English (en)"],
      ["Canonical URL", "http://example.org/Questionnaire/habits"],
      ["Content digest, as supplied and not checked here", "ab12"],
    ]);
    // Nothing to operate, and no claim that the analysis is complete.
    expect(queryByRole("button")).toBeNull();
    expect(queryByRole("tree")).toBeNull();
    expect(container.textContent).not.toMatch(/complete/);
  });

  it("reads every item and condition as a nested list in document order", () => {
    const { container } = render(
      <QuestionnaireOverview questionnaire={questionnaire} />,
    );
    expect(spoken(container)).toEqual([
      "1 Choice, Do you smoke?, linkId smoke, 2 conditions depend on it",
      "1 Group, Details, linkId details",
      "2 when, smoke = Yes (y)",
      "2 Integer, Packs per day, linkId packs",
      "1 Display, Well done, linkId never",
      "2 when, smoke = No (n)",
    ]);
  });

  it("uses the reader's language and says where a translation is missing", () => {
    const { container, getByRole, getAllByText } = render(
      <QuestionnaireOverview
        questionnaire={questionnaire}
        language="de-AT"
        uiLocale="de"
      />,
    );
    expect(getByRole("heading", { name: "Gewohnheiten" }).lang).toBe("de-AT");
    const note = "Keine Übersetzung für Österreichisches Deutsch (de-AT)";
    const optionNote =
      "1 Text ohne Übersetzung für Österreichisches Deutsch (de-AT)";
    expect(spoken(container)).toEqual([
      `1 Choice, Rauchen Sie?, ${optionNote}, linkId smoke, 2 Bedingungen hängen davon ab`,
      `1 Group, Details, ${note}, linkId details`,
      "2 wenn, smoke = Ja (y)",
      `2 Integer, Packs per day, ${note}, linkId packs`,
      "1 Display, Gut gemacht, linkId never",
      `2 wenn, smoke = No (n), ${note}`,
    ]);
    expect(getAllByText(note)).toHaveLength(3);
    expect(
      within(container).getAllByText("Packs per day", { selector: "[lang]" })[0]
        ?.lang,
    ).toBe("en");
  });

  it.each([
    {
      language: "de",
      untranslated: true,
      contents: [
        ["de", ""],
        ["DE", "Hallo"],
      ],
    },
    {
      language: "zh-Hant-TW",
      untranslated: true,
      contents: [["zh-Hant", "Hallo"]],
    },
    // `iw` is the former tag of `he`.
    { language: "he", untranslated: false, contents: [["iw", "Hallo"]] },
    { language: "in", untranslated: false, contents: [["id", "Halo"]] },
    // Both tags are one language in canonical form; the one as written decides.
    {
      language: "fil",
      untranslated: true,
      contents: [
        ["tl", "Kumusta"],
        ["fil", " "],
      ],
    },
  ])(
    "counts whether a reader of $language sees an untranslated text: $untranslated",
    ({ language, untranslated, contents }) => {
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={{
            resourceType: "Questionnaire",
            status: "draft",
            language: "en",
            item: [
              {
                linkId: "a",
                type: "choice",
                answerOption: [
                  {
                    valueString: "Hi",
                    _valueString: {
                      extension: contents.map(([lang, content]) => ({
                        url: "http://hl7.org/fhir/StructureDefinition/translation",
                        extension: [
                          { url: "lang", valueCode: lang },
                          { url: "content", valueString: content },
                        ],
                      })),
                    },
                  },
                ],
              },
            ],
          }}
          language={language}
        />,
      );
      expect(
        container.textContent.includes("1 text without a translation"),
      ).toBe(untranslated);
    },
  );

  it("reads a translation into a variant of the source language, as Preview does", () => {
    const { container } = render(
      <QuestionnaireOverview
        questionnaire={{
          resourceType: "Questionnaire",
          status: "draft",
          language: "he",
          item: [
            {
              linkId: "a",
              type: "choice",
              answerOption: [
                {
                  valueString: "Plain",
                  _valueString: {
                    extension: [
                      {
                        url: "http://hl7.org/fhir/StructureDefinition/translation",
                        extension: [
                          { url: "lang", valueCode: "iw-x-formal" },
                          { url: "content", valueString: "Formal" },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }}
        language="he-x-formal"
      />,
    );
    expect(container.textContent).toContain("Formal");
    expect(container.textContent).not.toContain("Plain");
  });

  it.each([
    ["en", "en-GB"],
    ["en-US", "en"],
  ])("lets source text in %s serve a reader of %s", (source, language) => {
    const { container } = render(
      <QuestionnaireOverview
        questionnaire={{ ...questionnaire, language: source }}
        language={language}
      />,
    );
    expect(container.textContent).not.toMatch(/without a translation|No trans/);
  });

  it("lists the answer options in the reader's language", () => {
    const { getByRole, rerender } = render(
      <QuestionnaireOverview questionnaire={questionnaire} />,
    );
    const options = (name: string) =>
      within(getByRole("list", { name }))
        .getAllByRole("listitem")
        .map((option) => [
          option.textContent,
          option.querySelector<HTMLElement>("[lang]")?.lang,
        ]);
    expect(options("Answer options")).toEqual([
      ["Yes (y)", "en"],
      ["No (n)", "en"],
    ]);
    rerender(
      <QuestionnaireOverview
        questionnaire={questionnaire}
        language="de"
        uiLocale="de"
      />,
    );
    expect(options("Antwortoptionen")).toEqual([
      ["Ja (y)", "de"],
      ["No (n)", "en"],
    ]);
  });

  describe("answer options", () => {
    const optionsOf = (
      item: Record<string, unknown>,
      { language = "en", ...root }: Record<string, unknown> = {},
    ) => {
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={{
            ...questionnaire,
            ...root,
            item: [{ linkId: "a", type: "choice", text: "A", ...item }],
          }}
          language={language as string}
        />,
      );
      const shown = query(container, ".anvil-overview-options");
      return {
        notes: [...shown.querySelectorAll("p")].map(
          ({ textContent }) => textContent,
        ),
        options: [...shown.querySelectorAll("li")].map(
          ({ textContent }) => textContent,
        ),
      };
    };
    const colors = (fields: Record<string, unknown>) => ({
      contained: [
        {
          resourceType: "ValueSet",
          id: "colors",
          title: "Colors",
          _title: german("Farben"),
          ...fields,
        },
      ],
    });
    const concepts = (...codes: unknown[]) => ({
      compose: {
        include: [{ system, concept: codes.map((code) => ({ code })) }],
      },
    });
    const fromSet = { answerValueSet: "#colors" };
    const source = "Options from the value set Colors, #colors";
    const rules =
      "The value set has further rules or is not complete here, so its options can differ from this list.";

    it("are read by the type of their value", () => {
      expect(
        optionsOf(
          {
            answerOption: [
              { valueString: "Often", _valueString: german("Oft") },
              { valueInteger: 3 },
              { valueDate: "2026-01-01" },
              {
                valueReference: {
                  reference: "Location/1",
                  display: "Office",
                  _display: german("Büro"),
                },
              },
              { valueReference: { identifier: { value: "123" } } },
              { valueCoding: { code: "k" }, initialSelected: true },
            ],
          },
          { language: "de" },
        ).options,
      ).toEqual(["Oft", "3", "2026-01-01", "Büro", "123", "k (preselected)"]);
    });

    it("tell apart what has the same text and code", () => {
      const coding = { code: "1", display: "Yes" };
      expect(
        optionsOf({
          answerOption: [
            { valueCoding: { ...coding, system: "urn:a" } },
            { valueCoding: { ...coding, system: "urn:b" } },
            { valueCoding: { ...coding, system: "urn:a", code: "2" } },
          ],
        }).options,
      ).toEqual(["Yes (1, urn:a)", "Yes (1, urn:b)", "Yes (2)"]);
    });

    it("say which of them cannot be read", () => {
      const answerOption = [
        {},
        { valueCoding: null },
        { valueCoding: { code: {}, display: 1 } },
        { valueString: 42 },
        { valueString: " " },
        { valueReference: { display: {} } },
        { valueQuantity: {} },
        { valueInteger: "Often" },
        { valueDate: 42 },
        { valueCoding: { code: 123, display: "Yes" } },
        { valueString: "Yes", valueCoding: { code: "n" } },
      ];
      expect(optionsOf({ answerOption }).options).toEqual(
        answerOption.map(
          (_option, index) => `Option ${index + 1} cannot be read`,
        ),
      );
    });

    it("name a value set outside the questionnaire and its starting answers", () => {
      expect(
        optionsOf({
          answerValueSet: "http://example.org/ValueSet/countries",
          initial: [{ valueCoding: { system, code: "ch", display: "Swiss" } }],
        }),
      ).toEqual({
        notes: [
          "Options from the value set http://example.org/ValueSet/countries",
          "The questionnaire does not contain its codes.",
        ],
        options: ["Swiss (ch, preselected)"],
      });
    });

    it("mark the starting answer from a value set", () => {
      expect(
        optionsOf(
          { ...fromSet, initial: [{ valueCoding: { system, code: "g" } }] },
          colors(concepts("r", "g")),
        ),
      ).toEqual({ notes: [source], options: ["r", "g (preselected)"] });
    });

    it("keep a starting answer that no option states", () => {
      const initial = [{ valueCoding: { system, code: "b", display: "Blue" } }];
      const blue = "Blue (b, preselected, not in this list)";
      expect(
        optionsOf({ ...fromSet, initial }, colors(concepts("r"))).options,
      ).toEqual(["r", blue]);
      expect(
        optionsOf({ initial, answerOption: [{ valueCoding: { code: "r" } }] })
          .options,
      ).toEqual(["r", blue]);
    });

    it("are not preselected where the question starts without them", () => {
      expect(
        optionsOf({
          type: "integer",
          answerOption: [{ valueInteger: 2, initialSelected: true }],
        }).options,
      ).toEqual(["2"]);
    });

    it("tell apart different answers with the same translation", () => {
      expect(
        optionsOf(
          {
            answerOption: ["Rarely", "Sometimes"].map((valueString) => ({
              valueString,
              _valueString: german("Selten"),
            })),
          },
          { language: "de" },
        ).options,
      ).toEqual(["Selten (Rarely)", "Selten (Sometimes)"]);
    });

    it("tell apart different answers that look the same", () => {
      const never = { code: "Never" };
      expect(
        optionsOf({
          answerOption: [
            { valueString: "Never" },
            { valueCoding: never },
            { valueCoding: { ...never, system } },
            { valueCoding: { ...never, system } },
          ],
        }).options,
      ).toEqual([
        "Never (String)",
        "Never (Coding)",
        `Never (${system})`,
        `Never (${system})`,
      ]);
    });

    it("give a source text that tells options apart its language", () => {
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={{
            ...questionnaire,
            item: [
              {
                linkId: "a",
                type: "choice",
                answerOption: ["Rarely", "Sometimes"].map((valueString) => ({
                  valueString,
                  _valueString: german("Selten"),
                })),
              },
            ],
          }}
          language="de"
          uiLocale="de"
        />,
      );
      expect(
        [
          ...container.querySelectorAll('li li [lang="en"], ul [lang="en"]'),
        ].map(({ textContent }) => textContent),
      ).toEqual(["Rarely", "Sometimes"]);
    });

    it("name a preselected reference once", () => {
      expect(
        optionsOf({
          answerOption: [
            {
              valueReference: { reference: "Location/1", display: "Office" },
              initialSelected: true,
            },
          ],
        }).options,
      ).toEqual(["Office (preselected)"]);
    });

    it("mark the option that Preview selects", () => {
      const yes = { system, code: "y", display: "Yes" };
      expect(
        optionsOf({
          answerOption: [
            { valueCoding: yes },
            { valueCoding: { ...yes, display: "No" }, initialSelected: true },
          ],
        }).options,
      ).toEqual(["Yes (y, preselected)", "No (y)"]);
      const reference = "Location/1";
      expect(
        optionsOf({
          type: "reference",
          answerOption: [{ valueReference: { reference, display: "Office" } }],
          initial: [{ valueReference: { reference } }],
        }).options,
      ).toEqual(["Office (preselected)"]);
    });

    it.each([
      {
        name: "selected options",
        item: {
          answerOption: [
            { valueString: "Yes", initialSelected: true },
            { valueString: "No", initialSelected: true },
          ],
        },
        options: ["Yes (preselected)", "No"],
      },
      {
        name: "initial codings",
        item: {
          answerOption: [
            { valueCoding: { system, code: "y" } },
            { valueCoding: { system, code: "n" } },
          ],
          initial: [
            { valueCoding: { system, code: "n" } },
            { valueCoding: { system, code: "y" } },
          ],
        },
        options: ["y", "n (preselected)"],
      },
    ])(
      "start a question with one answer with the first of its $name",
      ({ item, options }) => {
        const first =
          "The question takes one answer and starts with the first of its 2 starting answers.";
        expect(optionsOf(item)).toEqual({ notes: [first], options });
        expect(optionsOf({ ...item, repeats: true }).options).toEqual(
          options.map((option) =>
            option.replace(/ \(preselected\)|$/, " (preselected)"),
          ),
        );
      },
    );

    it("mark an option without a code in English", () => {
      expect(
        optionsOf({
          answerOption: [{ valueCoding: { system, display: "Yes" } }],
        }).options,
      ).toEqual(["Yes (no code)"]);
    });

    it("do not read values of a type or shape that options cannot have", () => {
      expect(
        optionsOf({
          answerOption: [
            { valueUnknown: "hello" },
            { valueBoolean: "false" },
            { valueInteger: 1.5 },
            { valueString: "Fine" },
          ],
        }),
      ).toEqual({
        notes: ["Options that cannot be read: 3."],
        options: [
          "Option 1 cannot be read",
          "Option 2 cannot be read",
          "Option 3 cannot be read",
          "Fine",
        ],
      });
    });

    it("read a value set in its own language in the language of the questionnaire", () => {
      const english = {
        extension: [
          {
            url: translationExtensionUrl,
            extension: [
              { url: "lang", valueCode: "en" },
              { url: "content", valueString: "Yes" },
            ],
          },
        ],
      };
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={
            {
              ...questionnaire,
              contained: [
                {
                  resourceType: "ValueSet",
                  id: "answers",
                  language: "de",
                  compose: {
                    include: [
                      {
                        system,
                        concept: [
                          { code: "y", display: "Ja", _display: english },
                        ],
                      },
                    ],
                  },
                },
              ],
              item: [
                {
                  linkId: "a",
                  type: "choice",
                  text: "A",
                  answerValueSet: "#answers",
                },
              ],
            } as unknown as Questionnaire
          }
        />,
      );
      const option = query(container, ".anvil-overview-options li span");
      expect([option.textContent, option.getAttribute("lang")]).toEqual([
        "Yes",
        "en",
      ]);
    });

    it("name a starting time as Preview starts with it", () => {
      expect(
        optionsOf({
          type: "time",
          answerOption: [{ valueTime: "12:00:00.500" }],
          initial: [{ valueTime: "12:00:00.500" }],
        }).options,
      ).toEqual(["12:00:00.500", "12:00:00.5 (preselected, not in this list)"]);
    });

    it("start with one answer where repeats is not a boolean", () => {
      expect(
        optionsOf({
          repeats: "false",
          answerOption: [
            { valueString: "Yes", initialSelected: true },
            { valueString: "No", initialSelected: true },
          ],
        }).options,
      ).toEqual(["Yes (preselected)", "No"]);
    });

    it("name a starting answer that cannot be read", () => {
      expect(
        optionsOf({
          answerOption: [{ valueCoding: { code: "a" } }],
          initial: [{ valueCoding: { system: 1, code: "b" } }],
        }).options,
      ).toEqual([
        "a",
        "A starting answer that cannot be read (preselected, not in this list)",
      ]);
    });

    it("tell apart what only white space distinguishes", () => {
      expect(
        optionsOf({
          answerOption: [
            { valueCoding: { system: "urn:a", code: "1", display: "Grade I" } },
            {
              valueCoding: { system: "urn:b", code: "1", display: "Grade  I" },
            },
          ],
        }).options,
      ).toEqual(["Grade I (1, urn:a)", "Grade  I (1, urn:b)"]);
    });

    it("name a value set whose title cannot be read", () => {
      expect(
        optionsOf(fromSet, {
          ...colors({
            ...concepts("r"),
            title: 42,
            name: "Severity",
            _name: german("Schweregrad"),
          }),
          language: "de",
        }).notes[0],
      ).toBe("Options from the value set Schweregrad, #colors");
    });

    it("show a starting answer without any options", () => {
      expect(
        optionsOf({ initial: [{ valueCoding: { system, code: "yes" } }] }),
      ).toEqual({
        notes: ["No answer options yet."],
        options: ["yes (preselected)"],
      });
    });

    it("mark the starting answer of another type", () => {
      const answerOption = [{ valueInteger: 1 }, { valueInteger: 2 }];
      expect(
        optionsOf({
          type: "integer",
          answerOption,
          initial: [{ valueInteger: 2 }],
        }).options,
      ).toEqual(["1", "2 (preselected)"]);
    });

    it("say that references and starting answers have no translation", () => {
      const note = "1 text without a translation into German (de).";
      const display = "Office";
      expect(
        optionsOf(
          {
            answerOption: [
              { valueReference: { reference: "Location/1", display } },
            ],
          },
          { language: "de" },
        ).notes,
      ).toEqual([note]);
      expect(
        optionsOf(
          {
            answerValueSet: "http://example.org/offices",
            initial: [{ valueCoding: { system, code: "o", display } }],
          },
          { language: "de" },
        ).notes[1],
      ).toContain(note);
    });

    it("say whether answers combine and which option deselects the others", () => {
      const symptom = (repeats: boolean, exclusive: boolean) =>
        optionsOf({
          repeats,
          answerOption: [
            { valueCoding: { system, code: "cough", display: "Cough" } },
            { valueCoding: { system, code: "fever", display: "Fever" } },
            {
              valueCoding: { system, code: "none", display: "None" },
              ...(exclusive && {
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/questionnaire-optionExclusive",
                    valueBoolean: true,
                  },
                ],
              }),
            },
          ],
        });
      expect(symptom(true, true)).toEqual({
        notes: ["Several answers can be given."],
        options: [
          "Cough (cough)",
          "Fever (fever)",
          "None (none, deselects the others)",
        ],
      });
      expect(symptom(true, false)).toEqual({
        notes: ["Several answers can be given."],
        options: ["Cough (cough)", "Fever (fever)", "None (none)"],
      });
      // With one answer, choosing an option always replaces the others.
      expect(symptom(false, true)).toEqual({
        notes: [],
        options: ["Cough (cough)", "Fever (fever)", "None (none)"],
      });
    });

    it("say that a question without options takes several answers", () => {
      expect(optionsOf({ type: "string", repeats: true })).toEqual({
        notes: ["Several answers can be given."],
        options: [],
      });
    });

    it("mark an exclusive option whose coding cannot be read", () => {
      const { options } = optionsOf({
        repeats: true,
        answerOption: [
          { valueCoding: { system, code: "a", display: "A" } },
          {
            valueCoding: { system },
            extension: [
              {
                url: "http://hl7.org/fhir/StructureDefinition/questionnaire-optionExclusive",
                valueBoolean: true,
              },
            ],
          },
        ],
      });
      expect(options[1]).toContain("deselects the others");
    });

    it("count an option translated only into an extended tag as untranslated", () => {
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={{
            ...questionnaire,
            item: [
              {
                linkId: "a",
                type: "choice",
                text: "A",
                _text: german("A de"),
                answerOption: [
                  {
                    valueString: "Yes",
                    _valueString: {
                      extension: [
                        {
                          url: translationExtensionUrl,
                          extension: [
                            { url: "lang", valueCode: "de-x-demo" },
                            { url: "content", valueString: "Ja" },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          }}
          language="de"
        />,
      );
      expect(query(container, ".anvil-overview-options li").textContent).toBe(
        "Yes",
      );
      expect(spoken(container)[0]).toContain("1 text without a translation");
    });

    it("count what a long list leaves out", () => {
      const option = (index: number) => ({ valueString: `Option ${index}` });
      const many = Array.from({ length: 100 }, (_, index) => option(index));
      expect(
        optionsOf({
          answerOption: [...many.slice(0, 30), { valueInteger: "invalid" }],
        }).notes,
      ).toEqual([
        "Options that cannot be read: 1. 30 of 31 options are listed.",
      ]);
      const { notes, options } = optionsOf({
        repeats: true,
        answerOption: many.map((entry) => ({
          ...entry,
          initialSelected: true,
        })),
      });
      expect(notes).toEqual([
        "Several answers can be given. 60 of 100 options are listed. 100 options are preselected.",
      ]);
      expect(options).toHaveLength(60);
    });

    it("read a value set in its own language", () => {
      const { notes, options } = optionsOf(fromSet, {
        ...colors({
          language: "de",
          title: "Farben",
          _title: undefined,
          compose: {
            include: [{ system, concept: [{ code: "g", display: "Gelb" }] }],
          },
        }),
        language: "de",
      });
      expect(notes).toEqual(["Options from the value set Farben, #colors"]);
      expect(options).toEqual(["Gelb (g)"]);
    });

    it("say that Grove cannot open the questionnaire with a nested code", () => {
      const { notes, options } = optionsOf(
        {
          ...fromSet,
          initial: [{ valueCoding: { system, code: "b" } }],
        },
        colors({
          expansion: {
            contains: [
              { system, code: "a", contains: [{ system, code: "b" }] },
            ],
          },
        }),
      );
      expect(notes.join(" ")).toContain(
        "Starting answers with which Grove cannot open the questionnaire: 1.",
      );
      expect(options).toEqual(["a", "b (preselected)"]);
    });

    it("note that Grove offers only the first level of an expansion", () => {
      expect(
        optionsOf(
          fromSet,
          colors({
            expansion: {
              contains: [
                { system, code: "a", contains: [{ system, code: "b" }] },
              ],
            },
          }),
        ).notes,
      ).toContain(rules);
    });

    it("tell apart options whose labels read the same", () => {
      expect(
        optionsOf({
          answerOption: [
            { valueCoding: { system, code: "n", display: "No" } },
            { valueCoding: { system, code: "No (n)" } },
            { valueCoding: { system, code: "P", display: "Pass" } },
            { valueCoding: { system, code: "P ", display: "Pass" } },
          ],
        }).options,
      ).toEqual([
        `No (n, ${system})`,
        `No (n) (${system})`,
        "Pass (P)",
        'Pass ("P ")',
      ]);
    });

    it.each([
      ["attachment", { valueAttachment: { url: "https://example.org/a" } }],
      ["reference", { valueReference: { reference: "Patient/1" } }],
    ])(
      "say that Grove cannot open the questionnaire with a starting %s",
      (type, initial) => {
        const { container } = render(
          <QuestionnaireOverview
            questionnaire={
              {
                ...questionnaire,
                item: [{ linkId: "a", type, text: "A", initial: [initial] }],
              } as unknown as Questionnaire
            }
          />,
        );
        expect(query(container, ".anvil-overview-options").textContent).toBe(
          "Starting answers with which Grove cannot open the questionnaire: 1.",
        );
      },
    );

    it("read UCUM displays of a value set in every language", () => {
      const { notes, options } = optionsOf(fromSet, {
        ...colors({
          expansion: {
            contains: [
              {
                system: "http://unitsofmeasure.org",
                code: "kg",
                display: "kg",
              },
            ],
          },
        }),
        language: "de",
      });
      expect(options).toEqual(["kg"]);
      expect(notes.join(" ")).not.toContain("translation");
    });

    it("read a deeply nested expansion", () => {
      let entry: Record<string, unknown> = { code: "inner" };
      for (let level = 0; level < 500; level += 1)
        entry = { code: "r", contains: [entry] };
      expect(
        optionsOf(fromSet, {
          ...colors({ expansion: { contains: [entry] } }),
          language: "de",
        }).notes[1],
      ).toContain("30 of 501 options are listed.");
    });

    it("say that texts of a value set have no translation", () => {
      expect(
        optionsOf(fromSet, {
          ...colors({
            compose: {
              include: [{ system, concept: [{ code: "a", display: "Amber" }] }],
            },
          }),
          language: "de",
        }),
      ).toEqual({
        notes: [
          "Options from the value set Farben, #colors",
          "1 text without a translation into German (de).",
        ],
        options: ["Amber (a)"],
      });
    });

    const codes = Array.from({ length: 40 }, (_, index) => `c${index}`);
    it.each([
      {
        name: "excluded codes",
        fields: {
          compose: {
            include: [{ system, concept: [{ code: "r" }] }],
            exclude: [{ system, concept: [{ code: "r" }] }],
          },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "an expansion and excluded codes",
        fields: {
          compose: { exclude: [{ system, concept: [{ code: "b" }] }] },
          expansion: { contains: [{ system, code: "r" }] },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "an expansion and an included value set",
        fields: {
          compose: {
            include: [
              { system, concept: [{ code: "r" }] },
              { valueSet: ["https://example.org/more"] },
            ],
          },
          expansion: { contains: [{ system, code: "r" }] },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "an expansion and a filtered include",
        fields: {
          compose: {
            include: [
              { system, concept: [{ code: "r" }] },
              {
                system,
                filter: [{ property: "concept", op: "is-a", value: "r" }],
              },
            ],
          },
          expansion: { contains: [{ system, code: "r" }] },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "a whole code system",
        fields: {
          compose: {
            include: [{ system, concept: [{ code: "r" }] }, { system }],
          },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "an entry that groups others",
        fields: {
          expansion: {
            contains: [
              { code: "p", abstract: true, contains: [{ code: "r" }] },
            ],
          },
        },
        note: rules,
        options: ["p", "r"],
      },
      {
        name: "a filtered expansion",
        fields: {
          expansion: {
            parameter: [{ name: "filter", valueString: "r" }],
            contains: [{ code: "r" }],
          },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "a later page of unknown length",
        fields: { expansion: { offset: 10, contains: [{ code: "r" }] } },
        note: rules,
        options: ["r"],
      },
      {
        name: "malformed parts",
        fields: {
          compose: {
            include: [{ system, concept: [{ code: "r" }] }, null],
            exclude: { system },
          },
        },
        note: `Codes of the value set that cannot be read: 1. ${rules} 1 of 2 options are listed.`,
        options: ["r"],
      },
      {
        name: "a page of an expansion",
        fields: {
          expansion: { offset: 10, total: 200, contains: [{ code: "r" }] },
        },
        note: `${rules} 1 of 200 options are listed.`,
        options: ["r"],
      },
      {
        name: "an expansion without a code that compose names",
        fields: {
          ...concepts("r", "b"),
          expansion: { contains: [{ system, code: "r" }] },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "a total below the codes listed",
        fields: {
          expansion: {
            total: 1,
            contains: [
              { system, code: "r" },
              { system, code: "b" },
            ],
          },
        },
        note: rules,
        options: ["r", "b"],
      },
      {
        name: "a first page without a total",
        fields: {
          ...concepts("r", "b"),
          expansion: { offset: 0, contains: [{ system, code: "r" }] },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "a heading without a code",
        fields: {
          expansion: {
            total: 1,
            contains: [
              { abstract: true, display: "Group", contains: [{ code: "r" }] },
            ],
          },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "a nested list that is not a list",
        fields: {
          expansion: { contains: [{ code: "r", contains: { code: "g" } }] },
        },
        note: "Codes of the value set that cannot be read: 1. 1 of 2 options are listed.",
        options: ["r"],
      },
      {
        name: "unreadable codes",
        fields: concepts("r", 42),
        note: "Codes of the value set that cannot be read: 1. 1 of 2 options are listed.",
        options: ["r"],
      },
      {
        name: "many codes",
        fields: concepts(...codes),
        note: "31 of 40 options are listed.",
        initial: [{ valueCoding: { system, code: "c35" } }],
        options: [...codes.slice(0, 30), "c35 (preselected)"],
      },
      {
        name: "a first page of unknown length",
        fields: {
          expansion: {
            parameter: [{ name: "count", valueInteger: 1 }],
            contains: [{ code: "r" }],
          },
        },
        note: rules,
        options: ["r"],
      },
      {
        name: "a total that cannot be read",
        fields: { expansion: { total: "200", contains: [{ code: "r" }] } },
        note: rules,
        options: ["r"],
      },
      {
        name: "an expansion that lists none of its codes",
        fields: { ...concepts("r"), expansion: { total: 200, contains: [] } },
        note: rules,
        options: ["r"],
      },
      {
        name: "a long page of unknown length",
        fields: {
          expansion: { offset: 100, contains: codes.map((code) => ({ code })) },
        },
        note: `${rules} Only 30 options are listed.`,
        options: codes.slice(0, 30),
      },
      {
        name: "an expansion that cannot be read",
        fields: { ...concepts("r"), expansion: { contains: [null] } },
        note: rules,
        options: ["r"],
      },
    ])(
      "explain a value set with $name",
      ({ fields, note, initial, options }) => {
        expect(optionsOf({ ...fromSet, initial }, colors(fields))).toEqual({
          notes: [source, note],
          options,
        });
      },
    );

    it.each([
      {
        name: "two sources",
        item: { ...fromSet, answerOption: [{ valueString: "Blue" }] },
        notes: [
          "The question also names the value set #colors. Only one of the two is allowed.",
        ],
        options: ["Blue"],
      },
      {
        name: "an unreadable reference",
        item: { answerValueSet: { reference: "#colors" } },
        notes: [
          "The reference to the value set of this question cannot be read.",
        ],
        options: [],
      },
      {
        name: "a reference that Preview does not resolve",
        item: { answerValueSet: " #colors " },
        notes: [
          "Options from the value set  #colors ",
          "The questionnaire does not contain its codes.",
        ],
        options: [],
      },
      {
        name: "a slider",
        item: {
          type: "integer",
          answerOption: [{ valueInteger: 0 }, { valueInteger: 100 }],
          extension: [
            {
              url: "http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl",
              valueCodeableConcept: {
                coding: [
                  {
                    system: "http://hl7.org/fhir/questionnaire-item-control",
                    code: "slider",
                  },
                ],
              },
            },
          ],
        },
        notes: ["This item has answer options that it does not offer."],
        options: [],
      },
      {
        name: "a type that uses them only when it repeats",
        item: {
          type: "boolean",
          repeats: true,
          answerOption: [{ valueString: "Sometimes" }],
        },
        notes: ["Several answers can be given."],
        options: ["Sometimes"],
      },
      {
        name: "a type that uses none",
        item: { type: "boolean", answerOption: [{ valueString: "Yes" }] },
        notes: ["This item has answer options that it does not offer."],
        options: [],
      },
      {
        name: "a value set that its type does not use",
        item: { ...fromSet, type: "string" },
        notes: ["This item has answer options that it does not offer."],
        options: [],
      },
      {
        name: "no options",
        item: { answerOption: [] },
        notes: ["No answer options yet."],
        options: [],
      },
    ])("explain an item with $name", ({ item, notes, options }) => {
      expect(optionsOf(item, colors(concepts("r")))).toEqual({
        notes,
        options,
      });
    });
  });

  it("shows an item of any type and a condition with any value", () => {
    const { container } = render(
      <QuestionnaireOverview
        questionnaire={
          {
            ...questionnaire,
            item: [
              { linkId: "a", type: "__proto__", text: "A" },
              {
                linkId: "b",
                type: "open-choice",
                text: "B",
                enableWhen: [
                  {
                    question: "a",
                    operator: "=",
                    answerReference: { display: {} },
                  },
                ],
              },
            ],
          } as unknown as Questionnaire
        }
        uiLocale="de"
      />,
    );
    const types = [...container.querySelectorAll<HTMLElement>(".sr-only")];
    expect(
      types
        .filter(({ textContent }) => /__proto__|Open choice/i.test(textContent))
        .map(({ textContent, lang }) => [textContent, lang]),
    ).toEqual([
      ["__proto__", ""],
      ["Open choice", "en"],
    ]);
  });

  it("reads the text of the questionnaire in the language it is written in", () => {
    const { container } = render(
      <QuestionnaireOverview
        questionnaire={
          {
            ...questionnaire,
            language: "en-US",
            item: [
              {
                linkId: "a",
                type: "string",
                text: "Favorite color",
                _text: {
                  extension: [
                    {
                      url: translationExtensionUrl,
                      extension: [
                        { url: "lang", valueCode: "en" },
                        { url: "content", valueString: "Favourite colour" },
                      ],
                    },
                  ],
                },
              },
            ],
          } as unknown as Questionnaire
        }
        language="en-US"
      />,
    );
    expect(query(container, ".anvil-flow-item").textContent).toContain(
      "Favorite color",
    );
  });

  it("notes a starting answer that Grove uses only in part", () => {
    const { container } = render(
      <QuestionnaireOverview
        questionnaire={
          {
            ...questionnaire,
            item: [
              {
                linkId: "w",
                type: "quantity",
                text: "Weight",
                extension: [
                  {
                    url: "http://hl7.org/fhir/StructureDefinition/questionnaire-unit",
                    valueCoding: {
                      system: "http://unitsofmeasure.org",
                      code: "kg",
                    },
                  },
                ],
                initial: [
                  {
                    valueQuantity: {
                      value: 150,
                      system: "http://unitsofmeasure.org",
                      code: "[lb_av]",
                    },
                  },
                ],
              },
            ],
          } as unknown as Questionnaire
        }
      />,
    );
    expect(query(container, ".anvil-overview-options").textContent).toBe(
      "Starting answers that Grove leaves out or uses only in part: 1.",
    );
  });

  describe("conditions on options that read the same", () => {
    const render2 = (
      item: object,
      condition: object,
      language?: string,
      valueSetLanguage?: string,
    ) =>
      render(
        <QuestionnaireOverview
          questionnaire={
            {
              ...questionnaire,
              contained: [
                {
                  resourceType: "ValueSet",
                  id: "v",
                  language: valueSetLanguage,
                  expansion: {
                    contains: [
                      {
                        system: "urn:a",
                        code: "1",
                        display: valueSetLanguage ? "Ja" : "Yes",
                      },
                    ],
                  },
                },
              ],
              item: [
                { linkId: "a", type: "choice", text: "A", ...item },
                {
                  linkId: "b",
                  type: "display",
                  text: "B",
                  enableWhen: [{ question: "a", operator: "=", ...condition }],
                },
              ],
            } as unknown as Questionnaire
          }
          language={language}
          uiLocale="de"
        />,
      ).container;

    it("name the source string of a translation that two options share", () => {
      const container = render2(
        {
          answerOption: [
            { valueString: "Rarely", _valueString: german("Selten") },
            { valueString: "Sometimes", _valueString: german("Selten") },
          ],
        },
        { answerString: "Sometimes" },
        "de",
      );
      expect(spoken(container).at(-1)).toBe("2 wenn, a = “Selten” (Sometimes)");
      const source = [
        ...container.querySelectorAll(".anvil-flow-condition span[lang]"),
      ].map((span) => [span.textContent, span.getAttribute("lang")]);
      expect(source).toEqual([
        ["“Selten”", "de"],
        ["Sometimes", "en"],
      ]);
    });

    it("name the system of an answer that is none of the options", () => {
      const container = render2(
        { answerValueSet: "#v" },
        { answerCoding: { system: "urn:b", code: "1", display: "Yes" } },
      );
      expect(spoken(container).at(-1)).toBe(
        "2 wenn, a = Yes (1, urn:b), Vergleicht mit keiner der aufgeführten Optionen",
      );
    });

    it("keep the spelling of a time that several options record alike", () => {
      const container = render2(
        {
          answerOption: [
            { valueTime: "12:00:00.500" },
            { valueTime: "12:00:00.5" },
          ],
        },
        { answerTime: "12:00:00.5" },
      );
      expect(spoken(container).at(-1)).toBe("2 wenn, a = 12:00:00.5");
    });

    it("show the string of an open choice that a participant can enter", () => {
      const container = render2(
        {
          type: "open-choice",
          answerOption: [{ valueString: "Yes", _valueString: german("Ja") }],
        },
        { answerString: "Yes" },
        "de",
      );
      expect(spoken(container).at(-1)).toBe("2 wenn, a = “Ja” (“Yes”)");
    });

    it("show white space of a compared free text", () => {
      const container = render2({ type: "string" }, { answerString: "Yes " });
      expect(spoken(container).at(-1)).toBe('2 wenn, a = “Yes” ("Yes ")');
      // Print and screens keep the white space as written.
      expect(query(container, ".anvil-literal").textContent).toBe('"Yes "');
    });

    it("keep the precision of a compared time", () => {
      const container = render2(
        { answerOption: [{ valueTime: "12:00:00.5" }] },
        { answerTime: "12:00:00.500" },
      );
      expect(spoken(container).at(-1)).toMatch(
        /^2 wenn, a = 12:00:00\.500, .*Vergleicht mit keiner der aufgeführten Optionen$/,
      );
      const time = render2(
        { type: "time", answerOption: [{ valueTime: "12:00:00.500" }] },
        { answerTime: "12:00:00.5" },
      );
      expect(spoken(time).at(-1)).toContain("Vergleicht mit keiner");
    });

    it("show white space that tells strings apart", () => {
      const container = render2(
        {
          answerOption: [
            { valueString: "Positive" },
            { valueString: "Positive " },
          ],
        },
        { answerString: "Positive " },
      );
      expect(spoken(container).at(-1)).toBe(
        '2 wenn, a = “Positive” ("Positive ")',
      );
      expect(
        [...container.querySelectorAll(".anvil-overview-options li")].map(
          ({ textContent }) => textContent,
        ),
      ).toEqual(["Positive", 'Positive ("Positive ")']);
    });

    it("read an option without a display as the condition names it", () => {
      const container = render2(
        { answerOption: [{ valueCoding: { system, code: "y" } }] },
        {
          answerCoding: {
            system,
            code: "y",
            display: "Yes",
            _display: german("Ja"),
          },
        },
        "de",
      );
      expect(spoken(container).at(-1)).toBe("2 wenn, a = Ja (y)");
    });

    it("mark an option without a code", () => {
      const container = render2(
        { answerOption: [{ valueCoding: { system, display: "Yes" } }] },
        { answerCoding: { system, code: "y" } },
      );
      expect(query(container, ".anvil-overview-options li").textContent).toBe(
        "Yes (ohne Code)",
      );
    });

    it("find a time option however many zeros end its fraction", () => {
      const container = render2(
        { answerOption: [{ valueTime: "12:00:00.500" }] },
        { answerTime: "12:00:00.5" },
      );
      expect(spoken(container).at(-1)).toBe("2 wenn, a = 12:00:00.5");
    });

    it("show the string a participant enters for a translated open choice", () => {
      const container = render2(
        {
          type: "open-choice",
          answerOption: [
            { valueCoding: { system, code: "y", display: "Yes" } },
          ],
        },
        { answerString: "Under review", _answerString: german("In Prüfung") },
        "de",
      );
      expect(spoken(container).at(-1)).toBe(
        "2 wenn, a = “In Prüfung” (“Under review”, als freier Text eingegeben)",
      );
    });

    it("do not mark an option of an open choice that the overview cannot show as free text", () => {
      const container = render2(
        {
          type: "open-choice",
          answerOption: [{ valueString: "Yes", valueInteger: 1 }],
        },
        { answerString: "Yes" },
        "de",
      );
      expect(spoken(container).at(-1)).not.toContain("freier Text");
    });

    it("mark a string of an open choice without options as free text", () => {
      const container = render2(
        { type: "open-choice", answerValueSet: "https://example.org/other" },
        { answerString: "Other" },
        "de",
      );
      expect(spoken(container).at(-1)).toContain("als freier Text eingegeben");
    });

    it("show no answer to translate for a condition on whether an open choice without options is answered", () => {
      const container = render2(
        { type: "open-choice", answerValueSet: "https://example.org/other" },
        { operator: "exists", answerString: "Other" },
        "de",
      );
      expect(spoken(container).at(-1)).not.toMatch(/Übersetzung|freier Text/);
    });

    it("do not mark a coding of an open choice as free text", () => {
      const container = render2(
        {
          type: "open-choice",
          answerOption: [{ valueCoding: { system, code: "a", display: "A" } }],
        },
        { answerCoding: { system, code: "b", display: "B" } },
        "de",
      );
      expect(spoken(container).at(-1)).not.toContain("freier Text");
    });

    it("mark a string of an open choice that reads like a translated option as free text", () => {
      const container = render2(
        {
          type: "open-choice",
          answerOption: [{ valueString: "Yes", _valueString: german("Ja") }],
        },
        { answerString: "Ja" },
        "de",
      );
      expect(spoken(container).at(-1)).toBe(
        "2 wenn, a = “Ja” (als freier Text eingegeben), Keine Übersetzung für Deutsch (de)",
      );
      expect(
        [...container.querySelectorAll(".anvil-overview-options li")].map(
          ({ textContent }) => textContent,
        ),
      ).toEqual(["Ja"]);
    });

    it("read an unlisted answer in the language of the questionnaire", () => {
      const container = render2(
        { answerValueSet: "#v" },
        { answerCoding: { system: "urn:a", code: "2", display: "Other" } },
        "de",
        "de",
      );
      const [answer] = container.querySelectorAll(
        ".anvil-flow-condition .anvil-flow-text span[lang]",
      );
      expect(answer?.getAttribute("lang")).toBe("en");
      expect(spoken(container).at(-1)).toContain(
        "Keine Übersetzung für Deutsch (de)",
      );
    });

    it("name the language a value set is read in", () => {
      const container = render2(
        { answerValueSet: "#v" },
        { answerCoding: { system: "urn:a", code: "1" } },
        undefined,
        "de",
      );
      expect(spoken(container).at(-1)).toBe(
        "2 wenn, a = Ja (1), Keine Übersetzung für Englisch (en)",
      );
      expect(query(container, ".anvil-overview-options").textContent).toContain(
        "1 Text ohne Übersetzung für Englisch (en).",
      );
    });

    it("name the system of codes without a display that the condition names", () => {
      const container = render2(
        {
          answerOption: [
            { valueCoding: { system: "urn:a", code: "1" } },
            { valueCoding: { system: "urn:b", code: "1" } },
          ],
        },
        { answerCoding: { system: "urn:b", code: "1", display: "Yes" } },
      );
      expect(spoken(container).at(-1)).toBe("2 wenn, a = Yes (1, urn:b)");
    });

    it.each([
      ["urn:b", "Yes", "2 wenn, a = Yes (1, urn:b)"],
      ["urn:a", undefined, "2 wenn, a = Yes (1)"],
    ])(
      "tell a display the condition names from an option with it, on %s",
      (named, display, text) => {
        const container = render2(
          {
            answerOption: [
              { valueCoding: { system: "urn:a", code: "1", display: "Yes" } },
              { valueCoding: { system: "urn:b", code: "1" } },
            ],
          },
          { answerCoding: { system: named, code: "1", display } },
        );
        expect(spoken(container).at(-1)).toBe(text);
      },
    );

    it("name the system of a code that a starting answer has in another system", () => {
      const container = render2(
        {
          answerValueSet: "https://example.org/places",
          initial: [{ valueCoding: { system: "urn:country", code: "CA" } }],
        },
        { answerCoding: { system: "urn:state", code: "CA" } },
      );
      expect(spoken(container).at(-1)).toBe(
        "2 wenn, a = CA (urn:state), Hat für manche Antworten kein Ergebnis",
      );
    });

    it("name the system of codes that only their systems tell apart", () => {
      const container = render2(
        {
          answerOption: [
            { valueCoding: { system: "urn:a", code: "y", display: "Yes" } },
            { valueCoding: { system: "urn:b", code: "y", display: "Yes" } },
          ],
        },
        { answerCoding: { system: "urn:b", code: "y" } },
      );
      expect(spoken(container).at(-1)).toBe("2 wenn, a = Yes (y, urn:b)");
    });
  });

  it.each([
    [undefined, [["“Under review”", "en"]]],
    [
      "de",
      [
        ["“In Prüfung”", "de"],
        ["“Under review”", "en"],
      ],
    ],
  ])(
    "states the language of a compared string read in %s",
    (language, spans) => {
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={
            {
              ...questionnaire,
              item: [
                { linkId: "a", type: "string", text: "A" },
                {
                  linkId: "b",
                  type: "display",
                  text: "B",
                  _text: german("B"),
                  enableWhen: [
                    {
                      question: "a",
                      operator: "=",
                      answerString: "Under review",
                      _answerString: german("In Prüfung"),
                    },
                  ],
                },
              ],
            } as unknown as Questionnaire
          }
          language={language}
          uiLocale="de"
        />,
      );
      const condition = query(
        container,
        ".anvil-flow-condition .anvil-flow-text",
      );
      expect(
        [...condition.querySelectorAll("span[lang]")].map((span) => [
          span.textContent,
          span.getAttribute("lang"),
        ]),
      ).toEqual(spans);
    },
  );

  it.each([
    ["en", "a = (unreadable answer)"],
    ["de", "a = (nicht lesbare Antwort)"],
  ])(
    "says in %s that a condition's answer cannot be read",
    (uiLocale, text) => {
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={
            {
              ...questionnaire,
              item: [
                { linkId: "a", type: "string", text: "A" },
                {
                  linkId: "b",
                  type: "display",
                  text: "B",
                  enableWhen: [
                    {
                      question: "a",
                      operator: "=",
                      answerAttachment: { title: {} },
                    },
                  ],
                },
              ],
            } as unknown as Questionnaire
          }
          uiLocale={uiLocale}
        />,
      );
      expect(spoken(container).at(-1)).toContain(text);
    },
  );

  it.each([
    ["en", { expression: "%age >= 18" }, "%age >= 18"],
    ["de", {}, "Der enableWhenExpression hat keinen Text."],
  ])(
    "shows the text of an enableWhenExpression in %s",
    (uiLocale, valueExpression, text) => {
      const { container } = render(
        <QuestionnaireOverview
          questionnaire={
            {
              ...questionnaire,
              item: [
                {
                  linkId: "a",
                  type: "display",
                  text: "A",
                  extension: [
                    {
                      url: "http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression",
                      valueExpression: {
                        language: "text/fhirpath",
                        ...valueExpression,
                      },
                    },
                  ],
                },
              ],
            } as unknown as Questionnaire
          }
          uiLocale={uiLocale}
        />,
      );
      const row = query(container, ".anvil-flow-item");
      expect(row.textContent).toContain(text);
      expect(
        query(row, ".anvil-flow-diagnostic").getAttribute("title"),
      ).toBeNull();
    },
  );

  it("fits the lanes of a dense graph into a gutter a page can print", () => {
    const count = 100;
    const { container } = render(
      <QuestionnaireOverview
        questionnaire={
          {
            ...questionnaire,
            item: [
              ...Array.from({ length: count }, (_, index) => ({
                linkId: `q${index}`,
                type: "boolean",
                text: `Q${index}`,
              })),
              ...Array.from({ length: count }, (_, index) => ({
                linkId: `d${index}`,
                type: "display",
                text: `D${index}`,
                enableWhen: [
                  {
                    question: `q${index}`,
                    operator: "exists",
                    answerBoolean: true,
                  },
                ],
              })),
            ],
          } as unknown as Questionnaire
        }
      />,
    );
    const margins = [
      ...container.querySelectorAll<HTMLElement>(".anvil-flow-row"),
    ].map((row) => Number.parseFloat(row.style.marginLeft));
    expect(margins).toHaveLength(3 * count);
    expect(Math.max(...margins)).toBeLessThanOrEqual(8 + 120 + 16);
  });

  it("explains what keeps malformed input from being shown", () => {
    const { getByRole } = render(
      <QuestionnaireOverview
        questionnaire={
          { ...questionnaire, item: [null] } as unknown as Questionnaire
        }
      />,
    );
    expect(getByRole("alert").textContent).toContain("Questionnaire.item[0]");
  });

  it("explains in German that the questionnaire cannot be shown", () => {
    const { getByRole } = render(
      <QuestionnaireOverview
        questionnaire={
          { ...questionnaire, item: [null] } as unknown as Questionnaire
        }
        uiLocale="de"
      />,
    );
    const alert = getByRole("alert");
    expect(alert.lang).toBe("de");
    expect(alert.textContent).toMatch(
      /^Der Fragebogen kann nicht angezeigt werden: /,
    );
    expect(query(alert, "span").getAttribute("lang")).toBe("en");
  });

  it("shows that the analysis is incomplete and where", () => {
    const { getByRole, container } = render(
      <QuestionnaireOverview
        questionnaire={{
          ...questionnaire,
          extension: [{ url: "http://example.org/x", valueExpression: {} }],
          item: [
            ...(questionnaire.item ?? []),
            {
              linkId: "color",
              type: "choice",
              text: "Color",
              answerOption: [{ valueCoding: { code: "red" } }],
            },
            {
              linkId: "ghost",
              type: "string",
              text: "Ghost",
              enableWhen: [
                { question: "gone", operator: "=", answerString: "x" },
              ],
            },
            {
              linkId: "odd",
              type: "string",
              text: "Odd",
              enableWhen: [
                { question: "packs", operator: "=", answerString: "x" },
              ],
            },
          ],
        }}
      />,
    );
    expect(getByRole("note").textContent).toContain(
      "The analysis is incomplete",
    );
    expect(getByRole("note").textContent).toContain(
      "The questionnaire itself has an expression",
    );
    expect(spoken(container).slice(-5)).toEqual([
      "1 Choice, Color, Has an answer option, unit or starting answer without a coding system, linkId color",
      "1 String, Ghost, Unevaluated, linkId ghost",
      "2 when, gone = “x”, No item has this linkId",
      "1 String, Odd, Unevaluated, linkId odd",
      "2 when, packs = “x”, Cannot be evaluated",
    ]);
  });
  it.each([
    ["en", "Has no outcome for some answers", "1 condition has no outcome"],
    ["de", "Hat für manche Antworten kein Ergebnis", "1 Bedingung hat"],
  ])(
    "marks a condition that is open for some answers in %s",
    (uiLocale, note, count) => {
      const { getByRole, container } = render(
        <QuestionnaireOverview
          questionnaire={{
            ...questionnaire,
            item: [
              {
                linkId: "year",
                type: "choice",
                text: "Year",
                answerOption: [{ valueDate: "2025", initialSelected: true }],
              },
              {
                linkId: "new",
                type: "display",
                text: "New",
                enableWhen: [
                  { question: "year", operator: "=", answerDate: "2025-01-01" },
                ],
              },
            ],
          }}
          uiLocale={uiLocale}
        />,
      );
      expect(getByRole("note")).toBeTruthy();
      expect(spoken(container).at(-1)).toContain(note);
      expect(container.textContent).toContain(count);
    },
  );
});
