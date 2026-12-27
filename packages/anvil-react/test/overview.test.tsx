//
// This source file is part of the Anvil open-source project
//
// SPDX-FileCopyrightText: 2026 Stanford University and the project authors (see CONTRIBUTORS.md)
//
// SPDX-License-Identifier: MIT
//

import {
  type Questionnaire,
  type QuestionnaireItem,
  translationExtensionUrl,
} from "@schmiedmayerlab/anvil-core";
import { cleanup, render, within } from "@testing-library/react";
import { QuestionnaireOverview } from "../src";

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

  it("lists options that are no codings", () => {
    const { getByRole } = render(
      <QuestionnaireOverview
        questionnaire={{
          ...questionnaire,
          item: [
            {
              linkId: "a",
              type: "open-choice",
              answerOption: [
                { valueString: "Often", _valueString: german("Oft") },
                { valueInteger: 3 },
                { valueDate: "2026-01-01" },
                {},
              ] as QuestionnaireItem["answerOption"],
            },
          ],
        }}
        language="de"
      />,
    );
    expect(
      within(getByRole("list", { name: "Answer options" }))
        .getAllByRole("listitem")
        .map(({ textContent }) => textContent),
    ).toEqual(["Oft", "3", "2026-01-01", "Option 4"]);
  });

  it.each([
    {
      name: "names a value set that the questionnaire does not contain",
      reference: "http://example.org/ValueSet/countries",
      compose: undefined,
      note: "Options from the value set http://example.org/ValueSet/countries, which the questionnaire does not list.",
      listed: 0,
    },
    {
      name: "lists the codes of a contained value set",
      reference: "#colors",
      compose: { include: [{ system, concept: [{ code: "r" }] }] },
      note: "Options from the value set Colors (#colors).",
      listed: 1,
    },
    {
      name: "says when a value set can offer other codes",
      reference: "#colors",
      compose: {
        include: [{ system, concept: [{ code: "r" }] }, { system: "urn:all" }],
      },
      note: "Options from the value set Colors (#colors). The value set can offer other options than those listed here.",
      listed: 1,
    },
    {
      name: "cuts a long list and states its length",
      reference: "#colors",
      compose: {
        include: [
          {
            system,
            concept: Array.from({ length: 31 }, (_, i) => ({
              code: `c${String(i)}`,
            })),
          },
        ],
      },
      note: "Options from the value set Colors (#colors). The first 30 of 31 options are listed.",
      listed: 30,
    },
  ])("$name", ({ reference, compose, note, listed }) => {
    const { getByText, container } = render(
      <QuestionnaireOverview
        questionnaire={{
          ...questionnaire,
          contained: [
            {
              resourceType: "ValueSet",
              id: "colors",
              title: "Colors",
              compose,
            },
          ],
          item: [{ linkId: "a", type: "choice", answerValueSet: reference }],
        }}
      />,
    );
    expect(getByText(note)).toBeTruthy();
    expect(container.querySelectorAll("ul > li")).toHaveLength(listed);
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
      "1 Choice, Color, Has an answer option without a coding system, linkId color",
      "1 String, Ghost, Unevaluated, linkId ghost",
      "2 when, gone = “x”, No item has this linkId",
      "1 String, Odd, Unevaluated, linkId odd",
      "2 when, packs = “x”, Cannot be evaluated",
    ]);
  });
});
